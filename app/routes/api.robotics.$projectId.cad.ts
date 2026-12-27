/**
 * POST /api/robotics/:projectId/cad — generate the detailed 3D model (CadModel).
 * Body: { "action": "generate" } (default) — model the product from idea + BOM +
 *        concept-image prompt and persist it to spec_json.cad, so the 3D Model tab
 *        shows a real, product-matching model instead of crude auto boxes.
 *
 * Returns the new CadModel so the viewer can update without a full reload.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { json } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';
import { getRoboticsProject, listComponents, mergeSpec } from '~/lib/robotics/service';
import { normalizePlatform, ROBOTICS_PLATFORM_LABELS, type RoboticsSpec } from '~/lib/robotics/types';
import { generateCad } from '~/lib/robotics/cad-gen.server';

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
    await rateLimit(env.SESSIONS, 'robotics-cad', user.id, { max: 12, windowSecs: 120 }, requestId);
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

  const components = await listComponents(env.DB, roboticsId).catch(() => []);
  if (components.length === 0) {
    return json({ error: 'no_components' }, { status: 400 });
  }

  const cad = await generateCad(env, {
    idea: spec.idea || robotics.title,
    platform: ROBOTICS_PLATFORM_LABELS[normalizePlatform(robotics.target_platform)],
    imagePrompt: spec.imagePrompt ?? null,
    summary: spec.summary ?? null,
    components: components.map((c) => ({ name: c.name, category: c.category, spec: c.spec, purpose: c.purpose })),
  });

  if (!cad) return json({ error: 'generation_failed' }, { status: 502 });

  await mergeSpec(env.DB, roboticsId, { cad }).catch(() => undefined);
  return json({ ok: true, cad });
}
