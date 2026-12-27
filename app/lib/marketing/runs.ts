/**
 * Universal execution engine — run orchestration (Pages side).
 *
 * A "run" is one autonomous execution of a free-form user request. createRun is
 * Layer 1: it interprets the request into an execution plan, persists the run,
 * then turns each plan task into an umbrella marketing_campaign (tagged run_id)
 * and dispatches it through the EXISTING campaign -> job -> Durable Object
 * pipeline. The DOs provide the always-awake worker pool, per-task
 * checkpointing, and retries — no new runtime.
 *
 * Layer 3 (finalizeRun): once every task's jobs are terminal (or the hard
 * deadline passes), the supervisor reviews the outcomes, writes a delivery
 * report, and sets the terminal status (completed | partial | timed_out).
 */
import { queryOne, queryMany, execute, newId, writeAuditEvent } from '~/lib/db/client';
import { type MarketingRunRow, type RunStatus, normalizeDurationRange } from './types';
import {
  interpretRequest,
  type ExecutionPlan,
  type PlanTask,
  type StoreProfile,
  type PlanConstraints,
} from './interpreter';
import { getBrand, listCategories, listProducts, triggerCampaignRun } from './service';
import { reviewRun, type SupervisorReport } from './supervisor';

/** Hard timeout for a run (the user's "max time" exit path). */
const RUN_DEADLINE_HOURS = 6;

// ── Store profile (interpreter context) ─────────────────────────────────────

/** Gather the live catalogue + brand into the compact profile the interpreter plans against. */
export async function buildStoreProfile(env: Env, projectId: string): Promise<StoreProfile> {
  const [org, brand, categories, products] = await Promise.all([
    queryOne<{ store_name: string | null }>(
      env.DB,
      `SELECT store_name FROM marketing_orgs WHERE project_id = ?`,
      projectId,
    ),
    getBrand(env, projectId),
    listCategories(env, projectId),
    listProducts(env, projectId, { status: 'active', limit: 500 }),
  ]);

  const brandTone = [brand?.tone, brand?.visual_style].filter(Boolean).join(', ') || null;
  const defaultLanguage = 'English';

  return {
    storeName: org?.store_name ?? null,
    brandTone,
    defaultLanguage,
    productCount: products.length,
    categories: categories.map((c) => ({ id: c.id, title: c.title, productsCount: c.products_count })),
    products: products.map((p) => ({
      id: p.id,
      title: p.title,
      productType: p.product_type,
      price: p.price,
    })),
  };
}

// ── Run lifecycle ───────────────────────────────────────────────────────────

/** Map a plan task to an umbrella campaign + dispatch it through the existing pipeline. */
async function dispatchTask(
  env: Env,
  projectId: string,
  userId: string,
  runId: string,
  task: PlanTask,
): Promise<{ campaignId: string; enqueued: number }> {
  const isMotion = task.type === 'video' || task.type === 'story';
  const duration = isMotion
    ? normalizeDurationRange(task.videoMinSeconds, task.videoMaxSeconds)
    : { min: null, max: null };

  /**
   * Recurring tasks become recurring umbrella campaigns so the always-on
   * scheduler keeps regenerating them (daily/weekly); one-time tasks run once.
   */
  const schedule = task.schedule ?? 'once';
  const nextRunExpr =
    schedule === 'daily' ? `datetime('now', '+1 day')` : schedule === 'weekly' ? `datetime('now', '+7 days')` : 'NULL';

  const campaignId = newId('mcmp');
  await execute(
    env.DB,
    `INSERT INTO marketing_campaigns
       (id, project_id, user_id, name, content_type, format_size, scope_kind, scope_ref, schedule, language,
        video_min_seconds, video_max_seconds, status, run_id, next_run_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ${nextRunExpr}, datetime('now'), datetime('now'))`,
    campaignId,
    projectId,
    userId,
    `${task.scopeLabel} — ${task.type}`.slice(0, 200),
    task.type,
    task.format,
    task.scopeKind,
    task.scopeRef,
    schedule,
    task.language,
    duration.min,
    duration.max,
    runId,
  );

  const enqueued = await triggerCampaignRun(env, projectId, campaignId);

  return { campaignId, enqueued };
}

/**
 * Create and launch an autonomous run from a free-form request and/or explicit
 * structured constraints (content type, size, products, schedule, language,
 * video length). Interprets into a plan (Layer 1), persists the run + plan, then
 * dispatches every task. Returns the run row. The actual generation happens
 * server-side on the marketing worker's Durable Objects, so it continues after
 * the user leaves.
 */
export async function createRun(
  env: Env,
  projectId: string,
  userId: string,
  rawRequest: string,
  constraints?: PlanConstraints | null,
): Promise<MarketingRunRow> {
  const request = (rawRequest ?? '').trim().slice(0, 2000);
  const runId = newId('mrun');

  /**
   * Persist immediately (status=interpreting) so the run is durable even if the
   * model call is slow or the user navigates away.
   */
  await execute(
    env.DB,
    `INSERT INTO marketing_runs
       (id, project_id, user_id, raw_request, status, deadline_at, created_at, started_at, updated_at)
     VALUES (?, ?, ?, ?, 'interpreting', datetime('now', '+${RUN_DEADLINE_HOURS} hours'), datetime('now'), datetime('now'), datetime('now'))`,
    runId,
    projectId,
    userId,
    request,
  );

  let plan: ExecutionPlan;

  try {
    const profile = await buildStoreProfile(env, projectId);
    const result = await interpretRequest(env, request, profile, constraints);
    plan = result.plan;
  } catch (err) {
    await execute(
      env.DB,
      `UPDATE marketing_runs SET status = 'failed', error_message = ?, completed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
      String(err).slice(0, 500),
      runId,
    );

    const failed = await getRun(env, projectId, runId);

    if (failed) {
      return failed;
    }

    throw err;
  }

  // persist the normalized plan
  await execute(
    env.DB,
    `UPDATE marketing_runs
       SET goal = ?, plan_json = ?, priority = ?, max_retries = ?, estimated_assets = ?, stop_condition = ?,
           status = 'executing', updated_at = datetime('now')
     WHERE id = ?`,
    plan.goal,
    JSON.stringify(plan),
    plan.priority,
    plan.maxRetries,
    plan.estimatedAssets,
    plan.stopCondition,
    runId,
  );

  // dispatch every task through the existing durable pipeline
  let totalEnqueued = 0;

  for (const task of plan.tasks) {
    try {
      const { enqueued } = await dispatchTask(env, projectId, userId, runId, task);
      totalEnqueued += enqueued;
    } catch (err) {
      console.error('[marketing][run] dispatchTask error', err);
    }
  }

  // nothing got enqueued (e.g. empty catalogue) — close the run out as completed-empty
  if (totalEnqueued === 0) {
    await execute(
      env.DB,
      `UPDATE marketing_runs SET status = 'completed', completed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
      runId,
    );
  }

  await writeAuditEvent({
    db: env.DB,
    actorUserId: userId,
    entityType: 'marketing_run',
    entityId: runId,
    action: 'marketing_run_created',
    metadata: { projectId, tasks: plan.tasks.length, estimatedAssets: plan.estimatedAssets, enqueued: totalEnqueued },
  });

  const run = await getRun(env, projectId, runId);

  if (!run) {
    throw new Error('run vanished after creation');
  }

  return run;
}

export async function getRun(env: Env, projectId: string, runId: string): Promise<MarketingRunRow | null> {
  return queryOne<MarketingRunRow>(
    env.DB,
    `SELECT * FROM marketing_runs WHERE project_id = ? AND id = ?`,
    projectId,
    runId,
  );
}

export async function listRuns(env: Env, projectId: string, limit = 30): Promise<MarketingRunRow[]> {
  return queryMany<MarketingRunRow>(
    env.DB,
    `SELECT * FROM marketing_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?`,
    projectId,
    Math.min(limit, 100),
  );
}

/** Stop a running run: mark it failed and pause all its umbrella campaigns. */
export async function stopRun(env: Env, projectId: string, runId: string): Promise<void> {
  await execute(
    env.DB,
    `UPDATE marketing_runs SET status = 'failed', error_message = 'stopped by user', completed_at = datetime('now'), updated_at = datetime('now')
     WHERE project_id = ? AND id = ? AND status IN ('queued','interpreting','executing','supervising')`,
    projectId,
    runId,
  );
  await execute(
    env.DB,
    `UPDATE marketing_campaigns SET status = 'paused', updated_at = datetime('now') WHERE run_id = ?`,
    runId,
  );
}

/** Delete a run and all its umbrella campaigns, jobs, and vault assets. */
export async function deleteRun(env: Env, projectId: string, runId: string): Promise<void> {
  // stop first if still active
  await stopRun(env, projectId, runId);

  // delete vault assets linked to the run's jobs
  const jobs = await queryMany<{ id: string; asset_id: string | null }>(
    env.DB,
    `SELECT j.id, j.asset_id FROM marketing_jobs j
     JOIN marketing_campaigns c ON c.id = j.campaign_id
     WHERE c.run_id = ? AND j.project_id = ?`,
    runId,
    projectId,
  );

  for (const j of jobs) {
    if (j.asset_id) {
      await execute(env.DB, `DELETE FROM marketing_asset_links WHERE asset_id = ?`, j.asset_id).catch(() => undefined);
      await execute(env.DB, `DELETE FROM project_assets WHERE id = ?`, j.asset_id).catch(() => undefined);
    }

    await execute(env.DB, `DELETE FROM marketing_jobs WHERE id = ?`, j.id).catch(() => undefined);
  }

  // delete umbrella campaigns
  await execute(env.DB, `DELETE FROM marketing_campaigns WHERE run_id = ?`, runId);

  // delete the run itself
  await execute(env.DB, `DELETE FROM marketing_runs WHERE project_id = ? AND id = ?`, projectId, runId);
}

// ── Run jobs + finalization (Layer 3) ───────────────────────────────────────

export interface RunJob {
  id: string;
  campaign_id: string;
  product_id: string | null;
  content_type: string;
  format_size: string;
  status: string;
  asset_id: string | null;
  attempt_count: number;
  error_message: string | null;
  flagged_reason: string | null;
}

/** All jobs belonging to a run (joined through its umbrella campaigns). */
export async function listRunJobs(env: Env, projectId: string, runId: string): Promise<RunJob[]> {
  return queryMany<RunJob>(
    env.DB,
    `SELECT j.id, j.campaign_id, j.product_id, j.content_type, j.format_size, j.status,
            j.asset_id, j.attempt_count, j.error_message, j.flagged_reason
     FROM marketing_jobs j
     JOIN marketing_campaigns c ON c.id = j.campaign_id
     WHERE c.run_id = ? AND j.project_id = ?
     ORDER BY j.created_at ASC`,
    runId,
    projectId,
  );
}

export interface RunProgress {
  total: number;
  completed: number;
  failed: number;
  processing: number;
  queued: number;
  done: boolean;
}

function summarizeJobs(jobs: RunJob[]): RunProgress {
  let completed = 0;
  let failed = 0;
  let processing = 0;
  let queued = 0;

  for (const j of jobs) {
    if (j.status === 'completed') {
      completed += 1;
    } else if (j.status === 'failed') {
      failed += 1;
    } else if (j.status === 'processing') {
      processing += 1;
    } else {
      queued += 1;
    }
  }

  return {
    total: jobs.length,
    completed,
    failed,
    processing,
    queued,
    done: jobs.length > 0 && processing === 0 && queued === 0,
  };
}

/**
 * Move a run toward a terminal state. Idempotent and safe to call from the run
 * loader (real-time while viewing) or the worker cron (backstop when the user
 * has logged out). Three exit paths:
 *   - SUCCESS  every job completed
 *   - PARTIAL  some jobs failed after exhausting retries
 *   - TIMEOUT  the hard deadline passed before all jobs finished
 */
export async function finalizeRun(env: Env, projectId: string, runId: string): Promise<MarketingRunRow | null> {
  const run = await getRun(env, projectId, runId);

  if (!run) {
    return null;
  }

  // already terminal — nothing to do
  if (run.status === 'completed' || run.status === 'partial' || run.status === 'timed_out' || run.status === 'failed') {
    return run;
  }

  const jobs = await listRunJobs(env, projectId, runId);
  const progress = summarizeJobs(jobs);
  const pastDeadline = run.deadline_at ? Date.parse(run.deadline_at) < Date.now() : false;

  // still running and within deadline — leave as executing
  if (!progress.done && !pastDeadline) {
    return run;
  }

  const report: SupervisorReport = await reviewRun(env, run, jobs);

  let status: RunStatus;

  if (pastDeadline && !progress.done) {
    status = 'timed_out';
  } else if (progress.failed > 0 || report.flagged.length > 0) {
    status = 'partial';
  } else {
    status = 'completed';
  }

  await execute(
    env.DB,
    `UPDATE marketing_runs
       SET status = ?, supervisor_json = ?, completed_at = datetime('now'), updated_at = datetime('now')
     WHERE id = ?`,
    status,
    JSON.stringify(report),
    runId,
  );

  return getRun(env, projectId, runId);
}

/** Finalize every non-terminal run in a project (cron backstop). */
export async function finalizeStaleRuns(env: Env, projectId: string): Promise<void> {
  const open = await queryMany<{ id: string }>(
    env.DB,
    `SELECT id FROM marketing_runs WHERE project_id = ? AND status IN ('executing','supervising')`,
    projectId,
  );

  for (const r of open) {
    await finalizeRun(env, projectId, r.id).catch((err) => console.error('[marketing][finalizeRun]', err));
  }
}

/**
 * Finalize open runs across ALL projects. Called by the worker cron (HMAC) so
 * runs reach their terminal state + delivery report even when the user has
 * logged out and never reopens the Autopilot page. Returns how many runs were
 * moved to a terminal state.
 */
export async function finalizeAllOpenRuns(env: Env, limit = 200): Promise<number> {
  const open = await queryMany<{ id: string; project_id: string }>(
    env.DB,
    `SELECT id, project_id FROM marketing_runs WHERE status IN ('executing','supervising') ORDER BY created_at ASC LIMIT ?`,
    Math.min(limit, 500),
  );

  let finalized = 0;

  for (const r of open) {
    const updated = await finalizeRun(env, r.project_id, r.id).catch((err) => {
      console.error('[marketing][finalizeAllOpenRuns]', err);

      return null;
    });

    if (updated && (updated.status === 'completed' || updated.status === 'partial' || updated.status === 'timed_out')) {
      finalized += 1;
    }
  }

  return finalized;
}

export { summarizeJobs };
