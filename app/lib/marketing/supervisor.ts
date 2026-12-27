/**
 * Layer 3 — the Supervisor.
 *
 * After a run's tasks reach a terminal state, the supervisor reviews the
 * outcomes as a whole and produces a delivery report. The deterministic core
 * (always available) scores completion and lists what shipped vs what was
 * flagged; when an OpenRouter key is present it adds a short natural-language
 * summary. The report drives the run's terminal status (completed / partial /
 * timed_out) and is shown to the user as the final delivery note.
 */
import type { MarketingRunRow } from './types';
import type { RunJob } from './runs';
import { chatComplete, resolveTextProviders } from '~/lib/.server/llm/providers';

export interface SupervisorReport {
  approved: number;
  flagged: Array<{ jobId: string; reason: string }>;
  regenerate: string[];
  consistencyScore: number;
  delivered: number;
  total: number;
  summary: string;
}

/** Deterministic review: counts, flags, and a completion-based consistency score. */
function deterministicReview(jobs: RunJob[]): SupervisorReport {
  const total = jobs.length;
  let approved = 0;
  const flagged: Array<{ jobId: string; reason: string }> = [];
  const regenerate: string[] = [];

  for (const j of jobs) {
    if (j.status === 'completed' && j.asset_id) {
      approved += 1;
      continue;
    }

    if (j.status === 'failed') {
      const reason = j.flagged_reason || j.error_message || 'generation failed after retries';
      flagged.push({ jobId: j.id, reason: reason.slice(0, 200) });
      regenerate.push(j.id);
    }
  }

  const consistencyScore = total === 0 ? 0 : Math.round((approved / total) * 100);

  return {
    approved,
    flagged,
    regenerate,
    consistencyScore,
    delivered: approved,
    total,
    summary: '',
  };
}

function buildSummary(run: MarketingRunRow, base: SupervisorReport): string {
  if (base.total === 0) {
    return 'No assets were produced — the catalogue may be empty or the request matched no products.';
  }

  if (base.flagged.length === 0) {
    return `Delivered all ${base.delivered} assets for "${run.goal ?? run.raw_request}". Every piece passed review.`;
  }

  return `Delivered ${base.delivered} of ${base.total} assets. ${base.flagged.length} could not be completed after retries and were flagged for regeneration.`;
}

/**
 * Review a finished run. Always returns a report (deterministic core); upgrades
 * the summary with the model when possible. Never throws.
 */
export async function reviewRun(env: Env, run: MarketingRunRow, jobs: RunJob[]): Promise<SupervisorReport> {
  const base = deterministicReview(jobs);
  base.summary = buildSummary(run, base);

  if (base.total === 0 || resolveTextProviders(env).length === 0) {
    return base;
  }

  const sys =
    'You are the supervisor of an autonomous marketing content run. Given the goal and per-asset outcomes, write ONE concise sentence (<=32 words) summarizing what was delivered and any gaps, in a confident operational tone. Return ONLY that sentence, no JSON.';
  const user = [
    `Goal: ${run.goal ?? run.raw_request}`,
    `Delivered: ${base.delivered}/${base.total} assets.`,
    base.flagged.length ? `Flagged: ${base.flagged.length}.` : 'Flagged: none.',
    `Consistency score: ${base.consistencyScore}%.`,
  ].join('\n');

  const result = await chatComplete(env, {
    tier: 'fast',
    system: sys,
    user,
    temperature: 0.3,
    maxTokens: 80,
  });

  if (result?.content) {
    base.summary = result.content.slice(0, 300);
  }

  return base;
}
