import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { createUIMessageStream, createUIMessageStreamResponse, stepCountIs } from 'ai';
import { MAX_RESPONSE_SEGMENTS, MAX_TOKENS, SERVER_CONTINUE_PROMPT } from '~/lib/.server/llm/constants';
import { CONTINUE_PROMPT, getSystemPrompt, getAskSystemPrompt } from '~/lib/.server/llm/prompts';
import { FRONTEND_DESIGN_SKILL } from '~/lib/.server/llm/skills/frontend-design';
import { COLOR_INTELLIGENCE_RULES } from '~/lib/.server/llm/skills/color-intelligence';
import { buildAnimationInjection, detectAnimationNeeds } from '~/lib/.server/llm/skills/animation-skill';
import { buildDesignSystemPrompt, selectDesignSystem } from '~/lib/.server/llm/skills/design-system-engine';
import { getBuildModeSkill } from '~/lib/.server/llm/skills/build-modes';
import { getChatModeSkill } from '~/lib/.server/llm/skills/chat-modes';
import { normalizeBuildMode, buildModeNeedsNoDatabase, type BuildMode } from '~/lib/build-modes';
import { normalizeChatMode, type ChatMode } from '~/lib/chat-modes';
import { getAgent } from '~/lib/agents/service';
import { buildAgentSystemPrompt } from '~/lib/.server/llm/skills/agent-skills';
import { buildAgentTools } from '~/lib/agents/tools';
import { toolGroupsForSkills, type AgentToolGroup } from '~/lib/agents/skills-catalog';
import type { Agent } from '~/lib/agents/types';
import { streamText, type Messages, type StreamingOptions } from '~/lib/.server/llm/stream-text';
import { getLLMConfig } from '~/lib/.server/llm/api-key';
import { isAutoFixMessage } from '~/lib/autofix';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit, getClientIp } from '~/lib/middleware/rateLimit';
import { execute, queryOne } from '~/lib/db/client';
import {
  enqueueBuildJob,
  enqueueBuildJobIdempotent,
  markBuildJobCompleted,
  markBuildJobFailed,
  markBuildJobProcessing,
} from '~/lib/build-jobs';
import { getPlanLimits } from '~/lib/planLimits';
import { getMonthlyUsage, incrementMonthlyUsage } from '~/lib/usage';
import { assessPromptQuality } from '~/lib/prompt-quality';
import { MANDATORY_RESPONSIVITY_RULES, runVisualAssetPipeline } from '~/lib/media';
import { resolveProjectDatabase, type ResolvedProjectDatabase } from '~/lib/db-resolver';
import { provisionNovaDb } from '~/lib/services/novadb-provision';
import { nanoid } from 'nanoid';

/**
 * True when the streamed assistant text opened a build artifact but never closed
 * it — a reliable signal that the stream was truncated mid-build (so the project
 * would be left broken). Pure helper; safe in any bundle.
 */
function hasUnclosedArtifact(text: string): boolean {
  const opened = text.includes('<novaArcArtifact');
  const closed = text.includes('</novaArcArtifact>');
  return opened && !closed;
}

export async function action(args: ActionFunctionArgs) {
  return chatAction(args);
}

async function chatAction({ context, request }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);
  let buildJobId: string | null = null;

  // ── Auth gate ──────────────────────────────────────────────────────────────
  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  // ── Rate limit: 60 chat requests per minute per user ──────────────────────
  try {
    await rateLimit(env.SESSIONS, 'chat', user.id, { max: 60, windowSecs: 60 }, requestId);
  } catch (r) {
    return r as Response;
  }

  // ── Token quota check ──────────────────────────────────────────────────────
  // Enforced server-side against per-user monthly usage with lazy month rollover.
  const sub = await queryOne<{
    token_budget: number | null;
    expires_at: string | null;
    status: string;
    tier: string;
  }>(
    env.DB,
    `SELECT token_budget, expires_at, status, tier FROM subscriptions WHERE user_id = ?`,
    user.id,
  );

  const planLimits = getPlanLimits(user.planTier);
  const monthUsage = await getMonthlyUsage(env.DB, user.id);

  if (sub) {
    if (sub.status !== 'active') {
      return new Response(JSON.stringify({ error: { code: 'subscription_inactive', message: 'Subscription is not active', requestId } }), {
        status: 402, headers: { 'Content-Type': 'application/json' },
      });
    }
    if (sub.expires_at && new Date(sub.expires_at) < new Date()) {
      return new Response(JSON.stringify({ error: { code: 'subscription_expired', message: 'Demo account has expired', requestId } }), {
        status: 402, headers: { 'Content-Type': 'application/json' },
      });
    }

    // Demo accounts can use token_budget overrides; all other plans use
    // centralized plan limits. Bonus tokens are admin-granted and stack on top.
    const baseQuota = sub.token_budget ?? planLimits.aiTokensPerMonth;
    const effectiveQuota = baseQuota === null ? null : Math.max(0, baseQuota + monthUsage.bonus_ai_tokens);

    if (effectiveQuota !== null && monthUsage.ai_tokens_used >= effectiveQuota) {
      return new Response(JSON.stringify({ error: { code: 'token_quota_exceeded', message: 'Token quota exhausted', requestId } }), {
        status: 429, headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  let parsedBody: {
    messages: Messages;
    projectId?: string | null;
    model?: string | null;
    chatMode?: string | null;
    buildMode?: string | null;
    agentId?: string | null;
    clientMessageId?: string | null;
  };

  try {
    parsedBody = await request.json<{
      messages: Messages;
      projectId?: string | null;
      model?: string | null;
      chatMode?: string | null;
      buildMode?: string | null;
      agentId?: string | null;
      clientMessageId?: string | null;
    }>();
  } catch {
    return new Response('Invalid request payload. Please resend your prompt.', {
      status: 400,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }

  const { messages, projectId, buildMode: bodyBuildMode, chatMode: bodyChatMode, agentId: bodyAgentId, clientMessageId } = parsedBody;

  const latestUserPrompt = extractLatestUserText(messages);

  // Resolve the effective CHAT MODE (agent | plan | ask) — how the assistant should
  // behave this turn. Per-turn semantics: an explicit body value wins; otherwise fall
  // back to what's stored on the project; default to 'agent'. Persist when it changes
  // so the project remembers the last-used mode.
  let effectiveChatMode: ChatMode = 'agent';
  {
    let storedChatMode: ChatMode = 'agent';
    if (projectId?.startsWith('p_')) {
      const row = await queryOne<{ chat_mode: string | null }>(
        env.DB,
        `SELECT chat_mode FROM projects WHERE id = ? LIMIT 1`,
        projectId,
      ).catch(() => null);
      storedChatMode = normalizeChatMode(row?.chat_mode);
    }
    const requestedChatMode = bodyChatMode != null ? normalizeChatMode(bodyChatMode) : null;
    effectiveChatMode = requestedChatMode ?? storedChatMode;

    if (projectId?.startsWith('p_') && requestedChatMode != null && requestedChatMode !== storedChatMode) {
      await execute(
        env.DB,
        `UPDATE projects SET chat_mode = ?, updated_at = datetime('now') WHERE id = ?`,
        requestedChatMode,
        projectId,
      ).catch(() => {});
    }
  }

  // Resolve an optionally-selected custom agent. When the user picked one of their
  // agents in the composer, its brain (instructions + skills) REPLACES the default
  // mode prompt for this turn. Gated: the agent must be owned by the user, assigned
  // to this project, and not a browser agent (those run in the live-browser workspace).
  let agentBrain: string | null = null;
  let selectedAgentForTools: Agent | null = null;
  if (bodyAgentId && projectId?.startsWith('p_')) {
    const agent = await getAgent(env, bodyAgentId, user.id).catch(() => null);

    if (agent && !agent.requiresBrowser) {
      const assigned = await queryOne<{ agent_id: string }>(
        env.DB,
        `SELECT agent_id FROM agent_project_assignments WHERE agent_id = ? AND project_id = ? LIMIT 1`,
        bodyAgentId,
        projectId,
      ).catch(() => null);

      if (assigned) {
        agentBrain = buildAgentSystemPrompt(agent);
        selectedAgentForTools = agent;
      }
    }
  }

  // Resolve the effective build mode up front so it can steer BOTH the visual/audio
  // pipeline (e.g. Remotion-aware audio guidance) and the build-mode skill below.
  let effectiveBuildMode: BuildMode = 'auto';
  {
    let storedMode: BuildMode = 'auto';
    if (projectId?.startsWith('p_')) {
      const row = await queryOne<{ build_mode: string | null }>(
        env.DB,
        `SELECT build_mode FROM projects WHERE id = ? LIMIT 1`,
        projectId,
      ).catch(() => null);
      storedMode = normalizeBuildMode(row?.build_mode);
    }
    const requestedMode = normalizeBuildMode(bodyBuildMode);
    effectiveBuildMode = requestedMode !== 'auto' ? requestedMode : storedMode;

    if (projectId?.startsWith('p_') && requestedMode !== 'auto' && requestedMode !== storedMode) {
      await execute(
        env.DB,
        `UPDATE projects SET build_mode = ?, updated_at = datetime('now') WHERE id = ?`,
        requestedMode,
        projectId,
      ).catch(() => {});
    }
  }

  if (projectId?.startsWith('p_')) {
    try {
      const normalizedClientMessageId =
        typeof clientMessageId === 'string' && clientMessageId.trim().length > 0
          ? clientMessageId.trim().slice(0, 120)
          : null;

      if (normalizedClientMessageId) {
        const requestFingerprint = [
          user.id,
          projectId,
          effectiveBuildMode,
          latestUserPrompt.slice(0, 500),
        ].join('|');

        const { job, duplicate } = await enqueueBuildJobIdempotent({
          db: env.DB,
          projectId,
          userId: user.id,
          prompt: latestUserPrompt,
          buildMode: effectiveBuildMode,
          clientMessageId: normalizedClientMessageId,
          requestFingerprint,
        });

        buildJobId = job.id;

        if (!duplicate && job.status !== 'processing') {
          await markBuildJobProcessing(env.DB, job.id);
        }
      } else {
        const job = await enqueueBuildJob({
          db: env.DB,
          projectId,
          userId: user.id,
          prompt: latestUserPrompt,
          buildMode: effectiveBuildMode,
        });
        buildJobId = job.id;
        await markBuildJobProcessing(env.DB, job.id);
      }
    } catch (err) {
      console.error('[Chat] Failed to enqueue build job (non-fatal):', err);
    }
  }

  let assignedAssetsBlock: string | null = null;
  let assetManifestBlock: string | null = null;

  // The visual pipeline now resolves quickly: it inserts lightweight "pending" asset
  // rows with stable /asset/:id URLs and builds the manifest from them, then generates
  // the actual image/video bytes in the BACKGROUND. This guarantees the manifest is
  // always present (so the LLM embeds real asset URLs on the first build) without
  // blocking the chat stream long enough to crash the Worker. The /asset/:id route
  // serves a loading placeholder until the bytes land, and the Media panel streams
  // updates over WebSocket as each asset completes.
  //
  // Only run the pipeline when we're actually going to build (agent mode). In plan
  // mode the assistant is still asking clarifying questions / drafting a summary, and
  // in ask mode it never builds — pre-generating images/audio in those modes wastes
  // provider credits and surfaces a confusing "Generating background music…" toast
  // while the user is only planning. Assets are generated once the user approves and
  // the request comes back in agent mode.
  //
  // Also skip when the prompt is too thin to build from: in agent mode a weak prompt
  // triggers clarifying questions rather than a build, so pre-generating assets would
  // spend credits before we even know what to make.
  const promptTooThinForAssets = assessPromptQuality(latestUserPrompt).isLowContent;
  if (effectiveChatMode === 'agent' && !agentBrain && !promptTooThinForAssets) {
    try {
      const mediaPipeline = await runVisualAssetPipeline({
        env,
        projectId: projectId ?? null,
        user: { id: user.id, planTier: user.planTier },
        promptText: latestUserPrompt,
        buildMode: effectiveBuildMode,
      });

      assignedAssetsBlock = mediaPipeline.assignedBlock;
      assetManifestBlock = mediaPipeline.manifestBlock;

      // Generate the actual bytes after the response starts streaming.
      context.cloudflare.ctx.waitUntil(
        mediaPipeline.fulfill().catch((err) => console.error('[MediaPipeline] background fulfillment failed:', err)),
      );
    } catch (err) {
      console.error('[MediaPipeline] non-fatal pipeline failure:', err);
    }
  }

  // strict opus-only: every turn runs on Claude Opus 4.8 via OpenRouter (getLLMConfig).
  // Opus 4.8 has adaptive thinking, so auto-fix / error-fixing turns are handled by the
  // same model — there is no reasoning-model escalation and no non-Opus fallback.
  const isFixTurn = isAutoFixMessage(latestUserPrompt);
  const effectiveModelId = getLLMConfig(context.cloudflare.env, { reasoning: isFixTurn }).model;

  // ── Knowledge injection (P14) ─────────────────────────────────────────────
  // Read the user's custom instructions from user_settings and inject into
  // the system prompt so the AI follows their personal preferences/context.
  const knowledgeText = await queryOne<{ knowledge_text: string | null }>(
    env.DB,
    `SELECT knowledge_text FROM user_settings WHERE user_id = ?`,
    user.id,
  ).then((r) => r?.knowledge_text?.trim() || null).catch(() => null);

  // Build a compact project context block to inject into the system prompt.
  // This helps the AI stay consistent as projects grow (avoids re-generating
  // duplicate files, respects chosen frameworks, recalls prior decisions).
  let resolvedDb = projectId?.startsWith('p_')
    ? await resolveProjectDatabase(env, projectId, user.id).catch(() => null)
    : null;

  // ── Server-authoritative database connect ─────────────────────────────────
  // The user's resolved default provider (project override → account default) is
  // the source of truth — NOT whatever the model might guess. When that default is
  // NovaArc and the project isn't wired yet, provision it HERE, before the system
  // prompt is built, so the very first build starts with a real, fully-connected
  // database. The client attempts the same thing, but the server must not depend on
  // the client having succeeded (it can fail silently — e.g. on the home composer's
  // seed build), which is exactly what previously let Supabase slip in.
  if (
    projectId?.startsWith('p_') &&
    resolvedDb &&
    resolvedDb.provider === 'novarc' &&
    resolvedDb.autoConnectEligible &&
    !resolvedDb.projectConnected &&
    !buildModeNeedsNoDatabase(effectiveBuildMode)
  ) {
    const provisioned = await provisionNovaDb({
      env,
      projectId,
      providerReconciliation: 'inherit-preserving',
    }).catch(() => null);

    if (provisioned?.ok) {
      // Re-resolve so the injected context reflects the now-connected state.
      resolvedDb = await resolveProjectDatabase(env, projectId, user.id).catch(() => resolvedDb);
    }
  }

  const projectContext = await buildProjectContext(env, projectId ?? null);

  // Authoritative database directive — ALWAYS injected for DB-capable builds
  // (decoupled from whether the project has files yet) so the model can never
  // silently fall back to the wrong provider on a new project's first turn.
  const databaseContext = await buildDatabaseContext(env, projectId ?? null, resolvedDb, effectiveBuildMode);

  // Fetch the project's active design system (if any) and inject its agent guide.
  const designSystemContext = await buildDesignSystemContext(env, projectId ?? null);

  // Resolve the active BUILD MODE. The in-chat picker sends it in the request body;
  // the home composer persisted it on the project row. Precedence: an explicit body
  // value (the user just switched modes) wins over the stored value; when the body
  // value is a concrete mode that differs from what's stored, persist it so the mode
  // sticks for the rest of the project.
  const buildModeSkill = getBuildModeSkill(effectiveBuildMode);

  // Chat-mode contract — plan (interview → plan → build) or ask (discuss only).
  // null for 'agent' (default build behavior).
  const chatModeSkill = getChatModeSkill(effectiveChatMode);

  /**
   * If the user manually typed a bare "continue" command, apply the same
   * structured CONTINUE_PROMPT rules used by the automatic segment continuation.
   * Without this the LLM restarts from scratch instead of resuming the artifact.
   */
  const lastMessage = messages.at(-1);

  if (lastMessage?.role === 'user') {
    const textContent = typeof lastMessage.content === 'string'
      ? lastMessage.content
      : (lastMessage.content as Array<{ type: string; text?: string }>)
          .filter((p) => p.type === 'text')
          .map((p) => p.text ?? '')
          .join('');

    if (/^continue\.?\s*$/i.test(textContent)) {
      lastMessage.content = CONTINUE_PROMPT;
    }
  }

  // Build the merged system prompt.
  //
  // ASK MODE is discussion-only: it must NOT receive the build machinery (artifact /
  // diff / clarifying-question / plan protocols, design systems, asset manifests,
  // responsivity rules). Feeding those in is exactly what makes the model leak the
  // clarify funnel and try to build. Use a focused Ask prompt plus only the
  // conversational context (project facts + the user's custom instructions).
  let systemPrompt: string;

  // detect Arabic UI language from cookie to hint the model
  const reqCookies = request.headers.get('cookie') ?? '';
  const isArabicUI = /(?:^|;\s*)na_lang=ar/.test(reqCookies);
  const arabicInstruction = isArabicUI
    ? '<language_instruction>\nThe user interface is set to Arabic. When the user writes in Arabic, respond entirely in Arabic (Modern Standard Arabic). All prose, explanations, headings and comments visible to the user must be in Arabic. Code identifiers, variable names, and inline code comments should remain in English. If the user writes in English, respond in English.\n</language_instruction>'
    : null;

  if (effectiveChatMode === 'ask') {
    const askParts: string[] = [getAskSystemPrompt()];
    if (arabicInstruction) askParts.unshift(arabicInstruction);
    if (projectContext) askParts.push(projectContext);
    if (knowledgeText) askParts.push(`<custom_instructions>\n${knowledgeText}\n</custom_instructions>`);
    systemPrompt = askParts.join('\n\n');
  } else if (agentBrain) {
    // A custom agent is driving this turn — its brain replaces the mode prompt.
    // Keep it conversational (no build/artifact machinery), plus project facts and
    // the user's custom instructions for grounding.
    const agentParts: string[] = [agentBrain];
    if (arabicInstruction) agentParts.unshift(arabicInstruction);
    if (projectContext) agentParts.push(projectContext);
    if (knowledgeText) agentParts.push(`<custom_instructions>\n${knowledgeText}\n</custom_instructions>`);
    systemPrompt = agentParts.join('\n\n');
  } else {
    // Design skill always applied
    const systemParts: string[] = [getSystemPrompt()];
    if (arabicInstruction) systemParts.unshift(arabicInstruction);
    systemParts.push(FRONTEND_DESIGN_SKILL);

    // Color intelligence — HARD contrast/overlay rules, always injected (fixes white-on-white).
    systemParts.push(COLOR_INTELLIGENCE_RULES);

    // Build mode — the user-selected artifact contract (website / mobile / slides /
    // dataviz / animation / video / …). Injected high so it frames the whole build;
    // null when the mode is 'auto' (legacy infer-from-prompt behavior).
    if (buildModeSkill) systemParts.push(buildModeSkill);

    if (projectContext) systemParts.push(projectContext);

    // Database directive — which provider to use (and how), or whether to ask. Injected
    // for every DB-capable build so the model's database choice is never left to chance.
    if (databaseContext) systemParts.push(databaseContext);

    // Design system: prefer the project's manually-selected one; otherwise auto-select
    // a coherent token system from the prompt so every build is design-intelligent.
    if (designSystemContext) {
      systemParts.push(designSystemContext);
    } else if (latestUserPrompt) {
      const { preset } = selectDesignSystem(latestUserPrompt);
      systemParts.push(buildDesignSystemPrompt(preset));
    }

    // Animation pipeline — detect motion needs from the prompt and inject real CSS/JS skills.
    if (latestUserPrompt) {
      const animations = detectAnimationNeeds(latestUserPrompt);
      const animationBlock = buildAnimationInjection(animations);
      if (animationBlock) systemParts.push(animationBlock);
    }

    if (knowledgeText) systemParts.push(`<custom_instructions>\n${knowledgeText}\n</custom_instructions>`);
    if (assignedAssetsBlock) systemParts.push(assignedAssetsBlock);
    if (assetManifestBlock) systemParts.push(assetManifestBlock);
    systemParts.push(MANDATORY_RESPONSIVITY_RULES);

    // Chat mode — governs whether/how to build THIS turn (plan interview, ask-only).
    // Injected LAST so its rules take precedence over every build/asset instruction above
    // (in plan mode it suspends "build immediately"; in ask mode it forbids building at all).
    if (chatModeSkill) systemParts.push(chatModeSkill);

    systemPrompt = systemParts.join('\n\n');
  }

  try {
    // When a custom agent with web-research skills is driving, grant it those
    // (non-browser) tools so it can actually look things up. The default build
    // flow stays tool-free.
    let agentTools: ReturnType<typeof buildAgentTools> | undefined;
    if (agentBrain && selectedAgentForTools) {
      const groups = toolGroupsForSkills(selectedAgentForTools.skills.map((s) => s.id)).filter(
        (g): g is AgentToolGroup => g !== 'browser',
      );
      agentTools = buildAgentTools(groups);
    }

    const options: StreamingOptions = {
      system: systemPrompt,
      ...(agentTools
        ? { tools: agentTools, toolChoice: 'auto', stopWhen: stepCountIs(6) }
        : { toolChoice: 'none' }),
    };

    // Records token usage for one completed segment. Kept identical to the prior
    // onFinish logic — only the v5 usage field names differ (input/outputTokens).
    const recordUsage = async (usage: { inputTokens?: number; outputTokens?: number } | undefined) => {
      if (!usage?.outputTokens) {
        return;
      }

      const tokensUsed = (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);

      await Promise.all([
        incrementMonthlyUsage(env.DB, user.id, { aiTokensUsed: tokensUsed }),
        execute(
          env.DB,
          `UPDATE subscriptions SET tokens_used = tokens_used + ?, updated_at = datetime('now') WHERE user_id = ?`,
          tokensUsed,
          user.id,
        ),
        execute(
          env.DB,
          `INSERT INTO token_events (id, user_id, amount, direction, source, tokens_delta, created_at)
               VALUES (?, ?, ?, 'debit', 'chat', ?, datetime('now'))`,
          nanoid(20),
          user.id,
          tokensUsed,
          tokensUsed,
        ),
        execute(
          env.DB,
          `INSERT INTO daily_token_usage (user_id, date, tokens_used)
               VALUES (?, date('now'), ?)
               ON CONFLICT(user_id, date) DO UPDATE SET tokens_used = tokens_used + ?`,
          user.id,
          tokensUsed,
          tokensUsed,
        ),
        execute(
          env.DB,
          `UPDATE users SET last_active_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
          user.id,
        ),
      ]).catch(() => {
        // Non-fatal — don't break the stream if billing write fails
      });
    };

    const uiStream = createUIMessageStream({
      execute: async ({ writer }) => {
        let segments = 0;

        for (;;) {
          const result = streamText(messages, context.cloudflare.env, options, effectiveModelId);
          writer.merge(result.toUIMessageStream({ sendReasoning: true }));

          const [finishReason, content, usage] = await Promise.all([
            result.finishReason,
            result.text,
            result.usage,
          ]);

          await recordUsage(usage);
          segments++;

          // Continue when the model hit MAX_TOKENS (finishReason 'length') OR when the
          // streamed build was truncated mid-artifact (opened <novaArcArtifact> with no
          // closing tag) — a stream interruption that would otherwise leave the project
          // broken with missing files / unresolved imports and no auto-recovery.
          const needsContinue = finishReason === 'length' || hasUnclosedArtifact(content);

          if (!needsContinue || segments >= MAX_RESPONSE_SEGMENTS) {
            if (segments >= MAX_RESPONSE_SEGMENTS && needsContinue) {
              console.warn('Cannot continue message: Maximum segments reached');
            }

            if (buildJobId) {
              await markBuildJobCompleted(env.DB, buildJobId).catch(() => undefined);
            }

            break;
          }

          console.log(`Reached max token limit (${MAX_TOKENS}): Continuing message (segment ${segments})`);

          messages.push({ role: 'assistant', content });
          messages.push({ role: 'user', content: SERVER_CONTINUE_PROMPT });
        }
      },
    });

    return createUIMessageStreamResponse({ stream: uiStream });
  } catch (error) {
    console.error('[Chat] Fatal request failure:', error);

    if (buildJobId) {
      await markBuildJobFailed(
        env.DB,
        buildJobId,
        error instanceof Error ? error.message : String(error),
      ).catch(() => undefined);
    }

    await execute(
      env.DB,
      `INSERT INTO build_error_log (id, project_id, user_id, request_id, error_message, completed_steps, user_message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
      nanoid(20),
      projectId ?? null,
      user.id,
      requestId,
      (error instanceof Error ? error.message : String(error)).slice(0, 2000),
      'chat_route_fallback',
      latestUserPrompt.slice(0, 2000),
    ).catch(() => undefined);

    return new Response(buildEmergencyArtifactResponse({
      projectId,
      requestId,
      reason: error instanceof Error ? error.message : 'Unknown error',
    }), {
      status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

function buildEmergencyArtifactResponse(params: {
  projectId?: string | null;
  requestId: string;
  reason: string;
}): string {
  const artifactId = `artifact_emergency_${nanoid(8)}`;
  const escape = (v: string) =>
    v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const safeReason = escape(params.reason).slice(0, 300);
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>NovaArc Recovery Build</title>
    <style>
      body{margin:0;font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto;background:#0f172a;color:#e2e8f0;display:grid;place-items:center;min-height:100vh}
      .card{max-width:760px;background:#111827;border:1px solid #334155;border-radius:16px;padding:24px}
      h1{margin:0 0 8px;font-size:24px}
      p{line-height:1.6;color:#cbd5e1}
      .pill{display:inline-block;font-size:12px;padding:4px 10px;border-radius:999px;background:#1e293b;color:#93c5fd;border:1px solid #334155}
      code{background:#0b1220;border:1px solid #334155;border-radius:6px;padding:2px 6px}
    </style>
  </head>
  <body>
    <main class="card">
      <span class="pill">Recovery Build Active</span>
      <h1>Your project is ready in safe mode</h1>
      <p>NovaArc hit a temporary build issue and automatically generated this fallback so you never see a blank or dead state.</p>
      <p><strong>Request:</strong> <code>${escape(params.requestId)}</code></p>
      <p><strong>Project:</strong> <code>${escape(String(params.projectId ?? 'unknown'))}</code></p>
      <p><strong>Error:</strong> ${safeReason}</p>
      <p>Send your prompt again and NovaArc will continue from here.</p>
    </main>
  </body>
</html>`;

  return [
    '<novaArcArtifact title="Recovery Build" id="' + artifactId + '">',
    '<novaArcAction type="file" filePath="index.html">',
    html,
    '</novaArcAction>',
    '<novaArcAction type="shell">npm install --no-audit --no-fund --prefer-offline && npm run dev</novaArcAction>',
    '</novaArcArtifact>',
  ].join('\n');
}

// ── Project context injection (P12) ──────────────────────────────────────────

/**
 * Fetches the current file snapshot from R2 and builds a compact <project_context>
 * block to prepend to the system prompt. Capped at ~800 tokens.
 *
 * Returns null if the project has no files yet (first turn) or if anything fails.
 */
async function buildProjectContext(
  env: Env,
  projectId: string | null,
): Promise<string | null> {
  if (!projectId?.startsWith('p_')) return null;

  try {
    const r2Key = `projects/${projectId}/files.json`;
    const obj = await env.R2.get(r2Key);

    if (!obj) return null;

    const files = await obj.json<Record<string, string>>();

    if (!files || Object.keys(files).length === 0) return null;

    // Filter out vendor/build directories
    const SKIP = ['/node_modules/', '/.git/', '/dist/', '/.next/', '/build/'];
    const filteredPaths = Object.keys(files).filter(
      (p) => !SKIP.some((s) => p.includes(s)),
    );

    if (filteredPaths.length === 0) return null;

    // Sort by importance: package.json first, then entry points, then the rest
    const importance = (p: string) => {
      if (p.endsWith('package.json')) return 0;
      if (p.match(/\/?(main|index|app|entry)\.(tsx?|jsx?|mjs)$/i)) return 1;
      if (p.endsWith('.tsx') || p.endsWith('.jsx')) return 2;
      if (p.endsWith('.ts') || p.endsWith('.js')) return 3;
      return 4;
    };

    const sorted = [...filteredPaths].sort((a, b) => importance(a) - importance(b));

    // Limit to 30 paths to stay within token budget
    const displayPaths = sorted.slice(0, 30).map((p) =>
      p.replace(/^\/home\/project\//, '').replace(/^\/+/, ''),
    );

    // Parse dependencies from package.json
    let deps = '';
    const pkgPath = Object.keys(files).find((p) => p.endsWith('package.json'));

    if (pkgPath && files[pkgPath]) {
      try {
        const pkg = JSON.parse(files[pkgPath]) as { dependencies?: Record<string, string> };
        const depList = Object.keys(pkg.dependencies ?? {}).slice(0, 20);

        if (depList.length > 0) deps = depList.join(', ');
      } catch {
        // ignore parse errors
      }
    }

    const lines: string[] = [
      '<project_context>',
      `Files (${filteredPaths.length} total): ${displayPaths.join(', ')}${filteredPaths.length > 30 ? ', …' : ''}`,
    ];

    if (deps) lines.push(`Dependencies: ${deps}`);

    lines.push(
      'IMPORTANT: These files already exist in the project. Do NOT recreate them from scratch unless the user explicitly asks. Modify existing files instead.',
      '</project_context>',
    );

    return lines.join('\n');
  } catch {
    return null;
  }
}

/**
 * Builds the authoritative database directive injected into EVERY DB-capable build.
 *
 * Unlike the legacy inline block (which lived inside buildProjectContext and was
 * therefore skipped on a new project's first turn — before any files existed), this
 * runs unconditionally. The resolved provider (project override → account default)
 * is the single source of truth, so the model can never silently pick the wrong
 * database. Returns null for non-DB build modes and non-project chats.
 */
async function buildDatabaseContext(
  env: Env,
  projectId: string | null,
  resolvedDb: ResolvedProjectDatabase | null,
  buildMode: BuildMode,
): Promise<string | null> {
  if (!projectId?.startsWith('p_')) return null;

  // Purely presentational build modes (slides, video, animation, game, …) never use
  // a database — emitting a directive would only derail the build.
  if (buildModeNeedsNoDatabase(buildMode)) return null;

  try {
    const sbObj = await env.R2.get(`projects/${projectId}/supabase.json`);
    const ndbObj = await env.R2.get(`projects/${projectId}/novadb.json`);

    const resolvedProvider = resolvedDb?.isConfigured ? resolvedDb.provider : null;
    const providerScope = resolvedDb?.resolutionSource ?? 'fallback';

    const lines: string[] = [];

    if (resolvedProvider) {
      lines.push(
        '<database_context>',
        `Resolved provider: ${resolvedProvider}`,
        `Resolution source: ${providerScope}`,
        "This provider is the user's confirmed choice — it is mandatory. Build the entire data and auth layer on it.",
        'Do NOT use any other database. Do NOT ask the user about database setup and do NOT emit <detect_db_need/>.',
        'Do NOT generate any database setup UI such as "Add a Database to your Project" or "Connect DB" screens.',
        '</database_context>',
      );
    }

    if (resolvedProvider === 'supabase') {
      if (sbObj) {
        const sbConfig = await sbObj.json<{ url: string; tables: string[] }>();
        const tableInfo = sbConfig.tables?.length > 0
          ? `Tables available: ${sbConfig.tables.join(', ')}`
          : 'No tables created yet — create schema as needed.';

        lines.push(
          '<supabase_context>',
          `Supabase project URL: ${sbConfig.url}`,
          tableInfo,
          'Env vars already configured in this project: SUPABASE_URL, SUPABASE_ANON_KEY, NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY.',
          'Use createClient() from @supabase/supabase-js with the appropriate env var pair for this framework.',
          'NEVER hardcode credentials. Do NOT emit <detect_db_need/> — Supabase is already selected for this project.',
          '</supabase_context>',
        );
      } else if (resolvedDb?.supabaseUrl) {
        lines.push(
          '<supabase_context>',
          `Supabase project URL: ${resolvedDb.supabaseUrl}`,
          'Use Supabase for all persistence and auth. Do NOT ask the user to choose a database again.',
          'Do NOT generate any "Add Database" or connection CTA UI — Supabase is already configured.',
          'If env vars are missing at runtime, render a friendly placeholder; do not crash.',
          '</supabase_context>',
        );
      }

      return lines.join('\n');
    }

    if (resolvedProvider === 'novarc') {
      if (ndbObj) {
        const ndbConfig = await ndbObj.json<{ anonKey: string; tables?: string[] }>();
        const novaDbUrl = `${env.PUBLIC_APP_URL}/api/novadb/${projectId}`;
        const tableInfo = ndbConfig.tables?.length
          ? `Tables available: ${ndbConfig.tables.join(', ')}`
          : 'No tables created yet — run schema migrations via the migrate() helper.';

        lines.push(
          '<novadb_context>',
          `NovaArc Database URL: ${novaDbUrl}`,
          tableInfo,
          `Env vars already configured: VITE_NOVADB_URL = ${novaDbUrl}, VITE_NOVADB_KEY = ${ndbConfig.anonKey}`,
          'Create src/lib/novadb.js with query(sql, params) and auth.signUp/signIn/signOut/getUser helpers (see system prompt for exact implementation).',
          'Use query(sql, params) for all reads/writes. Use migrate(sql) to create tables (CREATE TABLE IF NOT EXISTS).',
          'NEVER hardcode credentials. Do NOT emit <detect_db_need/> — NovaArc DB is selected for this project.',
          '</novadb_context>',
        );
      } else {
        // Resolved to NovaArc but provisioning is unavailable (e.g. Turso not
        // configured on this server). Still pin the provider so the model never
        // falls back to Supabase; it must degrade gracefully on missing env.
        lines.push(
          '<novadb_context>',
          "This project uses the NovaArc built-in database provider (the user's default).",
          'Use the NovaArc data API (src/lib/novadb.js with query/migrate/auth helpers) for ALL data operations.',
          'Do NOT use Supabase. Do NOT ask the user about database setup. Do NOT emit <detect_db_need/>.',
          'Do NOT generate any "Add Database" or connection CTA UI — NovaArc DB is already configured.',
          'If env vars are missing at runtime, render a friendly placeholder — never crash.',
          '</novadb_context>',
        );
      }

      return lines.join('\n');
    }

    // No resolved provider — fall back to any pre-existing connection artifact, else
    // tell the model to ask the user (only when the app genuinely needs persistence).
    if (sbObj) {
      const sbConfig = await sbObj.json<{ url: string; tables: string[] }>();
      const tableInfo = sbConfig.tables?.length > 0
        ? `Tables available: ${sbConfig.tables.join(', ')}`
        : 'No tables created yet — the user just connected Supabase. You may create tables as needed.';

      lines.push(
        '<supabase_context>',
        `Supabase project URL: ${sbConfig.url}`,
        tableInfo,
        'Env vars already configured in this project: SUPABASE_URL, SUPABASE_ANON_KEY, NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY.',
        'Use createClient() from @supabase/supabase-js with the appropriate env var pair for this framework.',
        'NEVER hardcode credentials. Do NOT emit <detect_db_need/> — Supabase is already connected.',
        '</supabase_context>',
      );
    } else if (ndbObj) {
      const ndbConfig = await ndbObj.json<{ anonKey: string; tables?: string[] }>();
      const novaDbUrl = `${env.PUBLIC_APP_URL}/api/novadb/${projectId}`;
      const tableInfo = ndbConfig.tables?.length
        ? `Tables available: ${ndbConfig.tables.join(', ')}`
        : 'No tables created yet — run schema migrations via the migrate() helper.';

      lines.push(
        '<novadb_context>',
        `NovaArc Database URL: ${novaDbUrl}`,
        tableInfo,
        `Env vars already configured: VITE_NOVADB_URL = ${novaDbUrl}, VITE_NOVADB_KEY = ${ndbConfig.anonKey}`,
        'Create src/lib/novadb.js with query(sql, params) and auth helpers.',
        'Do NOT emit <detect_db_need/> — NovaArc Database is already connected.',
        '</novadb_context>',
      );
    } else {
      lines.push(
        '<db_not_connected>',
        'No database is connected to this project and no default provider has been resolved yet.',
        'If this project needs persistent data storage (user data, posts, tasks, etc.), emit <detect_db_need/> BEFORE the artifact tag.',
        'This will prompt the user to connect Supabase or create a NovaArc Database (no account needed).',
        'Do NOT use localStorage, IndexedDB, or any internal API as a database substitute.',
        '</db_not_connected>',
      );
    }

    return lines.length ? lines.join('\n') : null;
  } catch {
    // Non-fatal — database context is a best-effort enhancement.
    return null;
  }
}

/**
 * Fetches the active design system for a project and returns the compressed
 * agent-prompt guide to inject into the system prompt.
 * Returns null when no project, or no design system is set.
 */
async function buildDesignSystemContext(env: Env, projectId: string | null): Promise<string | null> {
  if (!projectId?.startsWith('p_')) return null;

  try {
    const row = await queryOne<{ name: string; content_agent: string }>(
      env.DB,
      `SELECT ds.name, ds.content_agent
       FROM projects p
       JOIN design_systems ds ON ds.id = p.design_system_id
       WHERE p.id = ?`,
      projectId,
    );

    if (!row || !row.content_agent) return null;

    return `<active_design_system name="${row.name}">\n${row.content_agent}\nApply this design system's exact tokens, typography, and components to all generated code in this project.\n</active_design_system>`;
  } catch {
    return null;
  }
}

function extractLatestUserText(messages: Messages): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role !== 'user') continue;

    if (typeof msg.content === 'string') {
      return msg.content;
    }

    if (Array.isArray(msg.content)) {
      return msg.content
        .filter((part: any) => part?.type === 'text' && typeof part?.text === 'string')
        .map((part: any) => part.text)
        .join('\n');
    }
  }

  return '';
}
