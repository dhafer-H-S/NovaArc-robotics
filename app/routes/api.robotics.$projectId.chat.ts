import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { createUIMessageStream, createUIMessageStreamResponse } from 'ai';
import { MAX_RESPONSE_SEGMENTS, MAX_TOKENS, SERVER_CONTINUE_PROMPT } from '~/lib/.server/llm/constants';
import { getSystemPrompt } from '~/lib/.server/llm/prompts';
import { getRoboticsSkill } from '~/lib/.server/llm/skills/robotics';
import { streamText, type Messages, type StreamingOptions } from '~/lib/.server/llm/stream-text';
import { getLLMConfig } from '~/lib/.server/llm/api-key';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit, getClientIp } from '~/lib/middleware/rateLimit';
import { execute, queryOne } from '~/lib/db/client';
import { getPlanLimits } from '~/lib/planLimits';
import { getMonthlyUsage, incrementMonthlyUsage } from '~/lib/usage';
import { loadProjectFilesSnapshot, persistProjectFilesSnapshot } from '~/lib/media';
import {
  getRoboticsProject,
  replaceComponents,
  listComponents,
  saveWiring,
  setPhaseStatus,
  setPlatform,
  mergeSpec,
  saveRoboticsMessages,
  reconcilePhases,
  type RoboticsChatMessage,
} from '~/lib/robotics/service';
import { parseRoboticsBlocks, parseFileActions, stripRoboticsTags } from '~/lib/robotics/parse-blocks';
import { normalizeDiagramJson } from '~/lib/robotics/diagram';
import { resolveMissingParts } from '~/lib/robotics/part-foundry.server';
import { extractComponents } from '~/lib/robotics/components-gen.server';
import {
  normalizePhase,
  normalizePlatform,
  inferPlatformFromText,
  ROBOTICS_PHASE_ORDER,
  type RoboticsSpec,
} from '~/lib/robotics/types';
import { normalizeChatMode, type ChatMode } from '~/lib/chat-modes';
import { nanoid } from 'nanoid';

function extractLatestUserText(messages: Messages): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role !== 'user') continue;
    if (typeof msg.content === 'string') return msg.content;
    if (Array.isArray(msg.content)) {
      return (msg.content as Array<{ type: string; text?: string }>)
        .filter((p) => p.type === 'text')
        .map((p) => p.text ?? '')
        .join('\n');
    }
  }
  return '';
}

function hasUnclosedArtifact(text: string): boolean {
  const opened = text.includes('<novaArcArtifact');
  const closed = text.includes('</novaArcArtifact>');
  return opened && !closed;
}

export async function action(args: ActionFunctionArgs) {
  return roboticsChatAction(args);
}

async function roboticsChatAction({ context, request, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const roboticsId = params.projectId ?? '';

  // OpenRouter (primary) or Hyperfusion (fallback) decides the model
  const modelId = getLLMConfig(env).model;

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  try {
    await rateLimit(env.SESSIONS, 'robotics-chat', user.id, { max: 60, windowSecs: 60 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const robotics = await getRoboticsProject(env.DB, roboticsId);
  if (!robotics || robotics.user_id !== user.id || robotics.status === 'deleted') {
    return new Response('Robotics project not found', { status: 404 });
  }

  // Token quota — same enforcement as the main chat route.
  const planLimits = getPlanLimits(user.planTier);
  const monthUsage = await getMonthlyUsage(env.DB, user.id);
  const quota = planLimits.aiTokensPerMonth;
  if (quota !== null && monthUsage.ai_tokens_used >= quota + monthUsage.bonus_ai_tokens) {
    return new Response(
      JSON.stringify({ error: { code: 'token_quota_exceeded', message: 'Token quota exhausted', requestId } }),
      { status: 429, headers: { 'Content-Type': 'application/json' } },
    );
  }

  let parsedBody: { messages: Messages; chatMode?: string | null };
  try {
    parsedBody = await request.json<{ messages: Messages; chatMode?: string | null }>();
  } catch {
    return new Response('Invalid request payload. Please resend your prompt.', { status: 400 });
  }

  const { messages } = parsedBody;
  const latestUserPrompt = extractLatestUserText(messages);
  const backingProjectId = robotics.project_id;

  const spec = safeSpec(robotics.spec_json);
  const platform = normalizePlatform(robotics.target_platform);
  const currentPhase = normalizePhase(robotics.current_phase);

  // Resolve the chat mode (agent | plan | ask). An explicit body value wins; else the
  // value stored on the backing project; else 'agent'. Persist when it changes so the
  // mode sticks across reloads. (Reuses the backing project's chat_mode column, which
  // is otherwise unused for robotics projects.)
  let effectiveChatMode: ChatMode = 'agent';
  {
    const stored = await queryOne<{ chat_mode: string | null }>(
      env.DB,
      `SELECT chat_mode FROM projects WHERE id = ? LIMIT 1`,
      backingProjectId,
    ).catch(() => null);
    const storedMode = normalizeChatMode(stored?.chat_mode);
    const requestedMode = parsedBody.chatMode != null ? normalizeChatMode(parsedBody.chatMode) : null;
    effectiveChatMode = requestedMode ?? storedMode;
    if (requestedMode != null && requestedMode !== storedMode) {
      await execute(
        env.DB,
        `UPDATE projects SET chat_mode = ?, updated_at = datetime('now') WHERE id = ?`,
        requestedMode,
        backingProjectId,
      ).catch(() => undefined);
    }
  }

  const roboticsSkill = getRoboticsSkill({
    origin: robotics.origin,
    platform,
    currentPhase,
    idea: spec.idea ?? '',
    hasReferencePhoto: !!robotics.reference_asset_id,
    chatMode: effectiveChatMode,
  });

  const reqCookies = request.headers.get('cookie') ?? '';
  const isArabicUI = /(?:^|;\s*)na_lang=ar/.test(reqCookies);
  const arabicInstruction = isArabicUI
    ? '<language_instruction>\nThe user interface is set to Arabic. Respond entirely in Arabic (MSA) for all prose; keep code identifiers and comments in English.\n</language_instruction>'
    : null;

  const systemParts = [getSystemPrompt(), roboticsSkill];
  if (arabicInstruction) systemParts.unshift(arabicInstruction);
  const systemPrompt = systemParts.join('\n\n');

  // Snapshot the client-visible history (already-clean strings) so we can persist the
  // full conversation once the turn (incl. any continuation segments) finishes.
  const baseMessages: RoboticsChatMessage[] = messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({
      role: m.role as 'user' | 'assistant',
      content:
        typeof m.content === 'string'
          ? m.content
          : (m.content as Array<{ type: string; text?: string }>)
              .filter((p) => p.type === 'text')
              .map((p) => p.text ?? '')
              .join('\n'),
    }));
  let assistantAccum = '';

  const persistBlocks = async (content: string) => {
    const blocks = parseRoboticsBlocks(content);

    for (const p of blocks.phases) {
      await setPhaseStatus(env.DB, roboticsId, p.phase, p.status).catch(() => undefined);
    }

    // Backfill: if the build reached phase X, every earlier phase is implicitly done
    // (the model often marks a later phase active without closing the earlier ones).
    const reachedIdx = blocks.phases.reduce((max, p) => {
      const idx = ROBOTICS_PHASE_ORDER.indexOf(p.phase);
      return idx > max ? idx : max;
    }, -1);
    for (let i = 0; i < reachedIdx; i++) {
      await setPhaseStatus(env.DB, roboticsId, ROBOTICS_PHASE_ORDER[i], 'done').catch(() => undefined);
    }
    // Self-heal any phase left stuck 'active' behind a completed later phase.
    if (blocks.phases.length > 0) {
      await reconcilePhases(env.DB, roboticsId).catch(() => undefined);
    }
    if (blocks.spec) {
      // Merge (don't replace) so mech/cad/instructions/tags/summary survive.
      await mergeSpec(env.DB, roboticsId, blocks.spec as Record<string, unknown>).catch(() => undefined);
      const specPlatform = (blocks.spec as { platform?: string }).platform;
      if (specPlatform) {
        await setPlatform(env.DB, roboticsId, normalizePlatform(specPlatform)).catch(() => undefined);
      }
    }
    if (blocks.cad) {
      await mergeSpec(env.DB, roboticsId, { cad: blocks.cad }).catch(() => undefined);
    }
    if (blocks.cadCode) {
      await mergeSpec(env.DB, roboticsId, { cadCode: blocks.cadCode }).catch(() => undefined);
    }
    if (blocks.components && blocks.components.length > 0) {
      await replaceComponents(env.DB, roboticsId, blocks.components).catch(() => undefined);

      // Keep the target platform in sync: if it's still unknown, infer it from the
      // chosen board so the wiring panel's "simulatable" gate is correct.
      if (platform === 'unknown') {
        const board =
          blocks.components.find((c) => c.category === 'board') ??
          blocks.components.find((c) => inferPlatformFromText(c.name) !== 'unknown');
        const inferred = inferPlatformFromText(board?.name);
        if (inferred !== 'unknown') {
          await setPlatform(env.DB, roboticsId, inferred).catch(() => undefined);
        }
      }
    }
    if (blocks.wiring) {
      // Normalize pin names to real Wokwi element names before storing so the saved
      // diagram + Wokwi export are wired correctly (fixes "D13" → "13" etc.).
      const normalized = { ...blocks.wiring, diagramJson: normalizeDiagramJson(blocks.wiring.diagramJson) };
      await saveWiring(env.DB, roboticsId, normalized).catch(() => undefined);

      // Agentic Part Foundry: provision any part the library doesn't know yet (e.g. a
      // Jetson/Pixhawk/industrial module) so the connection map renders it with real
      // pins. Synthesized + internet-grounded + persisted, so it's learned once.
      await resolveMissingParts(env, normalized.diagramJson, spec.idea || robotics.title).catch(() => undefined);
    }

    // Firmware: no client ActionRunner here, so write generated files into the
    // backing project's R2 snapshot so the ZIP download contains the code.
    const fileActions = parseFileActions(content);
    if (fileActions.length > 0) {
      try {
        const existing = (await loadProjectFilesSnapshot(env, backingProjectId)) ?? {};
        for (const f of fileActions) {
          const rel = f.filePath.replace(/^\/home\/project\//, '').replace(/^\/+/, '');
          existing[`/home/project/${rel}`] = f.content;
        }
        await persistProjectFilesSnapshot(env, backingProjectId, existing);
      } catch (err) {
        console.error('[Robotics] firmware persist failed:', err);
      }
    }
  };

  try {
    const options: StreamingOptions = {
      toolChoice: 'none',
      system: systemPrompt,
    };

    const uiStream = createUIMessageStream({
      execute: async ({ writer }) => {
        let segments = 0;

        for (;;) {
          const result = streamText(messages, env, options, modelId);
          writer.merge(result.toUIMessageStream({ sendReasoning: true }));

          const [finishReason, content, usage] = await Promise.all([
            result.finishReason,
            result.text,
            result.usage,
          ]);

          if (usage?.outputTokens) {
            const tokensUsed = (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
            await incrementMonthlyUsage(env.DB, user.id, { aiTokensUsed: tokensUsed }).catch(() => undefined);
          }

          assistantAccum += content;
          segments++;

          // Persist progress after EVERY segment — not only the last. A long, advanced
          // build (e.g. an ESP32 flight/motor controller) often exceeds the token limit
          // and streams across several continuation segments. Saving each segment means a
          // reload, network drop, or a failing continuation can't wipe out the phases,
          // components, wiring, firmware and conversation produced so far. All writes are
          // replace/set/merge, so repeating them on the growing text is safe.
          await persistBlocks(assistantAccum).catch(() => undefined);
          const cleaned = stripRoboticsTags(assistantAccum);
          if (cleaned) {
            // Keep the clarifying-questions block in the persisted copy so the clickable
            // cards can be rebuilt after a reload. It's stripped again for display on the
            // client; everything else (specs, wiring, firmware) stays stripped here.
            const questionsBlock = /<roboticsQuestions>[\s\S]*?<\/roboticsQuestions>/.exec(assistantAccum)?.[0];
            const persistedContent = questionsBlock ? `${cleaned}\n${questionsBlock}` : cleaned;
            await saveRoboticsMessages(env, backingProjectId, [
              ...baseMessages,
              { role: 'assistant', content: persistedContent },
            ]).catch(() => undefined);
          }

          const done =
            (finishReason !== 'length' && !hasUnclosedArtifact(content)) || segments >= MAX_RESPONSE_SEGMENTS;

          if (done) {
            break;
          }

          console.log(`[Robotics] Reached max token limit (${MAX_TOKENS}): continuing`);
          messages.push({ role: 'assistant', content });
          messages.push({ role: 'user', content: SERVER_CONTINUE_PROMPT });
        }

        // Safety net: the model sometimes presents the bill of materials only as prose and
        // forgets the <roboticsComponents> block, leaving the Parts tab empty — which also
        // blocks the wiring + instructions auto-generation (both gated on components). If the
        // finished turn described a build but emitted no components and none are stored yet,
        // distil the BOM from its own prose so Parts is a guaranteed deliverable.
        try {
          const finalBlocks = parseRoboticsBlocks(assistantAccum);
          const emittedComponents = (finalBlocks.components?.length ?? 0) > 0;
          const describesBuild =
            /##\s*(complete\s+)?parts?\s+list|bill of materials|\bBOM\b|flight controller|\bESC\b|motors?\b/i.test(
              assistantAccum,
            );
          if (!emittedComponents && describesBuild) {
            const existing = await listComponents(env.DB, roboticsId).catch(() => []);
            if (existing.length === 0) {
              const synthesized = await extractComponents(env, {
                idea: spec.idea || robotics.title || '',
                platform,
                assistantText: assistantAccum,
              }).catch(() => []);
              if (synthesized.length > 0) {
                await replaceComponents(env.DB, roboticsId, synthesized).catch(() => undefined);
                if (platform === 'unknown') {
                  const board =
                    synthesized.find((c) => c.category === 'board') ??
                    synthesized.find((c) => inferPlatformFromText(c.name) !== 'unknown');
                  const inferred = inferPlatformFromText(board?.name);
                  if (inferred !== 'unknown') {
                    await setPlatform(env.DB, roboticsId, inferred).catch(() => undefined);
                  }
                }
                await setPhaseStatus(env.DB, roboticsId, 'components', 'done').catch(() => undefined);
                console.log(`[Robotics] Synthesized ${synthesized.length} components from prose (no block emitted)`);
              }
            }
          }
        } catch (err) {
          console.error('[Robotics] component synthesis fallback failed:', err);
        }
      },
    });

    return createUIMessageStreamResponse({ stream: uiStream });
  } catch (error) {
    console.error('[Robotics] Fatal request failure:', error);
    return new Response('The robotics assistant hit an error. Please resend your message.', {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

function safeSpec(json: string | null): RoboticsSpec {
  if (!json) return {};
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? (parsed as RoboticsSpec) : {};
  } catch {
    return {};
  }
}
