/**
 * POST /api/robotics/:projectId/visual — generate the product-concept image.
 * :projectId is the robotics project id (rob_*). Runs synchronously (awaited) so it
 * works in local dev where background waitUntil tasks don't complete. Idempotent.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { json } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';
import { getRoboticsProject, listComponents } from '~/lib/robotics/service';
import { normalizePlatform, type RoboticsSpec } from '~/lib/robotics/types';
import { generateRoboticsConceptVisual, isMechanicalPartIdea, isFullMachineIdea } from '~/lib/robotics/visuals';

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
    await rateLimit(env.SESSIONS, 'robotics-visual', user.id, { max: 20, windowSecs: 60 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const robotics = await getRoboticsProject(env.DB, roboticsId);
  if (!robotics || robotics.user_id !== user.id || robotics.status === 'deleted') {
    return json({ error: 'not_found' }, { status: 404 });
  }

  const body = await request.json<{ force?: boolean }>().catch(() => ({}) as { force?: boolean });

  const spec: RoboticsSpec = (() => {
    try {
      return robotics.spec_json ? JSON.parse(robotics.spec_json) : {};
    } catch {
      return {};
    }
  })();

  const components = await listComponents(env.DB, roboticsId).catch(() => []);
  const parts = components.map((c) => c.name).filter(Boolean);

  // A build is a PURE mechanical part (render the part only, no electronics) when it
  // has no electronic components AND either the idea reads mechanical or a CAD-kernel
  // model exists. Any electronic component forces the electronics render.
  const ELECTRONIC = new Set([
    'board', 'compute', 'mcu', 'ai-accelerator', 'sensor', 'camera', 'lidar',
    'flight-controller', 'esc', 'motor', 'gps', 'power', 'connectivity', 'actuator', 'module',
  ]);
  const hasElectronics = components.some((c) => ELECTRONIC.has((c.category ?? '').toLowerCase()));
  const idea = spec.idea || robotics.title;
  const platform = normalizePlatform(robotics.target_platform);
  const mechanical =
    !hasElectronics &&
    platform === 'unknown' &&
    !isFullMachineIdea(idea) &&
    (isMechanicalPartIdea(idea) || (!!spec.cadCode && components.length === 0));

  const result = await generateRoboticsConceptVisual({
    env,
    backingProjectId: robotics.project_id,
    userId: user.id,
    planTier: user.planTier,
    idea,
    platform,
    parts,
    mechanical,
    force: !!body.force,
  });

  return json(result);
}
