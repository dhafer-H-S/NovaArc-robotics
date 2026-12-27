/**
 * POST /api/robotics/:projectId/instructions
 * Body:
 *   { "action": "generate" }                      → (re)generate the assembly checklist
 *   { "action": "toggle", "stepId": "...", "done": true }  → persist a checkbox
 *
 * The checklist lives in spec_json.instructions so checkbox state survives reloads.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { json } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';
import { getRoboticsProject, listComponents, getLatestWiring, updateSpec } from '~/lib/robotics/service';
import { normalizePlatform, ROBOTICS_PLATFORM_LABELS, type RoboticsSpec } from '~/lib/robotics/types';
import { generateInstructions } from '~/lib/robotics/instructions.server';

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
    await rateLimit(env.SESSIONS, 'robotics-instructions', user.id, { max: 20, windowSecs: 60 }, requestId);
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
    .json<{ action?: string; stepId?: string; done?: boolean }>()
    .catch(() => ({}) as { action?: string; stepId?: string; done?: boolean });

  if (body.action === 'toggle' && body.stepId) {
    const doc = spec.instructions;
    if (doc) {
      for (const phase of doc.phases) {
        for (const step of phase.steps) {
          if (step.id === body.stepId) step.done = !!body.done;
        }
      }
      await updateSpec(env.DB, roboticsId, spec).catch(() => undefined);
    }
    return json({ ok: true, instructions: spec.instructions ?? null });
  }

  // Default: generate.
  const components = await listComponents(env.DB, roboticsId).catch(() => []);
  const wiring = await getLatestWiring(env.DB, roboticsId).catch(() => null);
  const doc = await generateInstructions(env, {
    idea: spec.idea || robotics.title,
    platform: ROBOTICS_PLATFORM_LABELS[normalizePlatform(robotics.target_platform)],
    components: components.map((c) => ({ name: c.name, category: c.category, purpose: c.purpose })),
    wiringNotes: wiring?.notes ?? null,
  });

  if (!doc) return json({ error: 'generation_failed' }, { status: 502 });

  spec.instructions = doc;
  await updateSpec(env.DB, roboticsId, spec).catch(() => undefined);
  return json({ ok: true, instructions: doc });
}
