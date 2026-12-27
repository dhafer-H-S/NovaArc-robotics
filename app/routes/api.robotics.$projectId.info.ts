/**
 * POST /api/robotics/:projectId/info — persist editable INFO-tab fields.
 * Body (one of):
 *   { "action": "tags", "tags": ["..."] }
 *   { "action": "summary", "summary": "..." }
 *   { "action": "imagePrompt", "imagePrompt": "..." }
 *   { "action": "notes", "notes": "..." }
 *   { "action": "regenerateSummary" }   → LLM writes a fresh summary
 *
 * All fields live in spec_json so they persist with the build.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { json } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';
import { getRoboticsProject, listComponents, updateSpec } from '~/lib/robotics/service';
import { normalizePlatform, ROBOTICS_PLATFORM_LABELS, type RoboticsSpec } from '~/lib/robotics/types';
import { chatComplete } from '~/lib/.server/llm/providers';

async function regenerateSummary(env: Env, idea: string, platform: string, parts: string[]): Promise<string | null> {
  const result = await chatComplete(env, {
    tier: 'fast',
    system:
      'Write a concise 2-3 sentence technical summary of a hardware build for its project page. ' +
      'No preamble, no markdown, just the summary paragraph.',
    user: `Build: ${idea}\nPlatform: ${platform}\nKey parts: ${parts.slice(0, 12).join(', ')}\n\nSummary:`,
    temperature: 0.4,
    maxTokens: 220,
    timeoutMs: 30_000,
  });
  return result?.content.trim() || null;
}

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const roboticsId = params.projectId ?? '';

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  try {
    await rateLimit(env.SESSIONS, 'robotics-info', user.id, { max: 40, windowSecs: 60 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const robotics = await getRoboticsProject(env.DB, roboticsId);
  if (!robotics || robotics.user_id !== user.id || robotics.status === 'deleted') {
    return json({ error: 'not_found' }, { status: 404 });
  }

  const spec: RoboticsSpec = (() => {
    try {
      return robotics.spec_json ? JSON.parse(robotics.spec_json) : {};
    } catch {
      return {};
    }
  })();

  const body = await request
    .json<{ action?: string; tags?: unknown; summary?: unknown; imagePrompt?: unknown; notes?: unknown }>()
    .catch(() => ({}) as Record<string, unknown>);

  switch (body.action) {
    case 'tags':
      spec.tags = Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 20) : [];
      break;
    case 'summary':
      spec.summary = String(body.summary ?? '').slice(0, 2000);
      break;
    case 'imagePrompt':
      spec.imagePrompt = String(body.imagePrompt ?? '').slice(0, 500);
      break;
    case 'notes':
      spec.notes = String(body.notes ?? '').slice(0, 20000);
      break;
    case 'regenerateSummary': {
      const components = await listComponents(env.DB, roboticsId).catch(() => []);
      const summary = await regenerateSummary(
        env,
        spec.idea || robotics.title,
        ROBOTICS_PLATFORM_LABELS[normalizePlatform(robotics.target_platform)],
        components.map((c) => c.name),
      );
      if (!summary) return json({ error: 'generation_failed' }, { status: 502 });
      spec.summary = summary;
      break;
    }
    default:
      return json({ error: 'unknown_action' }, { status: 400 });
  }

  await updateSpec(env.DB, roboticsId, spec).catch(() => undefined);
  return json({
    ok: true,
    info: { tags: spec.tags ?? [], summary: spec.summary ?? '', imagePrompt: spec.imagePrompt ?? '', notes: spec.notes ?? '' },
  });
}
