/**
 * POST /api/robotics/:projectId/cad-code — generate the CAD-kernel source.
 * Body:
 *   { "action": "generate" }                          → write Replicad code from the brief
 *   { "action": "repair", "error": "...", "code": "..." } → fix code that failed to run
 *
 * The code is persisted to spec_json.cadCode and executed client-side (OpenCASCADE
 * WASM worker) to produce a real BREP solid with STEP/STL export.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { json } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';
import { getRoboticsProject, listComponents, mergeSpec } from '~/lib/robotics/service';
import { normalizePlatform, ROBOTICS_PLATFORM_LABELS, type RoboticsSpec } from '~/lib/robotics/types';
import { generateCadCode } from '~/lib/robotics/cad-code-gen.server';
import { analyzeConceptImage, analysisToBrief } from '~/lib/robotics/image-analysis.server';
import { isFullMachineIdea } from '~/lib/robotics/visuals';
import { listProjectAssets } from '~/lib/media';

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
    await rateLimit(env.SESSIONS, 'robotics-cadcode', user.id, { max: 15, windowSecs: 120 }, requestId);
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
    .json<{ action?: string; error?: string; code?: string }>()
    .catch(() => ({}) as { action?: string; error?: string; code?: string });

  const components = await listComponents(env.DB, roboticsId).catch(() => []);
  const platform = normalizePlatform(robotics.target_platform);
  const idea = spec.idea || robotics.title;

  // Ground the model on the ACTUAL concept image: analyze it (once, cached) so the
  // kernel reproduces the same object the user saw on the Info page. Skip on repair
  // (the error is the signal, not the look) to keep repairs fast.
  let imageBrief: string | null = null;
  if (body.action !== 'repair') {
    let analysis = spec.imageAnalysis ?? null;
    if (!analysis) {
      const assets = await listProjectAssets(env, robotics.project_id).catch(() => []);
      const savedImage = assets.find(
        (a) => a.asset_type === 'image' && !a.is_deleted && a.save_status === 'saved',
      );
      if (savedImage) {
        const fresh = await analyzeConceptImage(env, savedImage.id, idea).catch(() => null);
        if (fresh) {
          analysis = fresh;
          await mergeSpec(env.DB, roboticsId, { imageAnalysis: fresh }).catch(() => undefined);
          console.log(`[Robotics] CAD grounded on concept image: ${fresh.subject}`);
        }
      }
    }
    if (analysis) imageBrief = analysisToBrief(analysis);
  }

  // A full machine (drone/rover/robot/vehicle) should be modelled as the whole
  // assembly, not a single part. Count motors to drive the arm/rotor count.
  const motorCount = components.filter((c) => (c.category ?? '').toLowerCase() === 'motor').reduce(
    (sum, c) => sum + Math.max(1, Math.round(c.quantity ?? 1)),
    0,
  );
  const fullMachine = isFullMachineIdea(idea) || motorCount >= 3;
  const rotorCount = motorCount >= 3 ? motorCount : undefined;

  const code = await generateCadCode(env, {
    idea,
    platform: platform === 'unknown' ? undefined : ROBOTICS_PLATFORM_LABELS[platform],
    imageAnalysis: imageBrief,
    imagePrompt: spec.imagePrompt ?? null,
    summary: spec.summary ?? null,
    components: components.map((c) => ({ name: c.name, category: c.category, spec: c.spec })),
    fullMachine,
    rotorCount,
    repairError: body.action === 'repair' ? (body.error ?? null) : null,
    previousCode: body.action === 'repair' ? (body.code ?? spec.cadCode ?? null) : null,
  });

  if (!code) return json({ error: 'generation_failed' }, { status: 502 });

  await mergeSpec(env.DB, roboticsId, { cadCode: code }).catch(() => undefined);
  return json({ ok: true, cadCode: code });
}
