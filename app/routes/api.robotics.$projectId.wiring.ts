/**
 * POST /api/robotics/:projectId/wiring — generate or regenerate the wiring diagram.
 * Body: { "action": "generate" }  → build a full diagram.json from the BOM (used when
 *                                    the tab is empty — guarantees wiring exists).
 *        { "action": "enrich" }    → complete power/ground + labels on the current diagram.
 *        { "action": "fix", "issues": [...] } → fix specific wiring issues.
 * When no diagram exists yet, any action falls back to "generate".
 *
 * Persists the new revision, provisions any missing parts, and returns the new diagram
 * + part defs so the WIRING window updates directly (not via the chat).
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { json } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';
import { getRoboticsProject, listComponents, getLatestWiring, saveWiring, mergeSpec } from '~/lib/robotics/service';
import { normalizePlatform, ROBOTICS_PLATFORM_LABELS, isConnectionMapPlatform, type RoboticsSpec, type WiringGuide } from '~/lib/robotics/types';
import { parseDiagram } from '~/lib/robotics/diagram';
import { getPartsByTypes } from '~/lib/robotics/parts';
import { resolveMissingParts } from '~/lib/robotics/part-foundry.server';
import { regenerateWiring, generateWiring } from '~/lib/robotics/wiring-gen.server';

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
    await rateLimit(env.SESSIONS, 'robotics-wiring', user.id, { max: 20, windowSecs: 60 }, requestId);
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
    .json<{ action?: string; issues?: unknown }>()
    .catch(() => ({}) as { action?: string; issues?: unknown });
  const issues = Array.isArray(body.issues) ? body.issues.map((x) => String(x)).slice(0, 20) : [];

  const platformKey = normalizePlatform(robotics.target_platform);
  const platformLabel = ROBOTICS_PLATFORM_LABELS[platformKey];
  const components = await listComponents(env.DB, roboticsId).catch(() => []);
  const wiring = await getLatestWiring(env.DB, roboticsId);

  // Decide the path: generate from scratch when asked, or when there's nothing to
  // enrich yet; otherwise enrich/fix the existing diagram in place.
  const wantGenerate = body.action === 'generate' || !wiring?.diagram_json;

  let result: { diagramJson: string; notes: string | null } | null = null;
  let guide: WiringGuide | null = null;
  if (wantGenerate) {
    if (components.length === 0) {
      return json({ error: 'no_components' }, { status: 400 });
    }
    const gen = await generateWiring(env, {
      idea: spec.idea || robotics.title,
      platform: platformLabel,
      platformKey,
      components: components.map((c) => ({ name: c.name, category: c.category, purpose: c.purpose })),
      connectionMap: isConnectionMapPlatform(platformKey),
    });
    if (gen) {
      result = { diagramJson: gen.diagramJson, notes: gen.notes };
      guide = gen.guide;
    }
  } else {
    const mode = body.action === 'fix' ? 'fix' : 'enrich';
    const types = parseDiagram(wiring!.diagram_json!).parts.map((p) => p.type);
    const partDefs = await getPartsByTypes(env.DB, types).catch(() => ({}));
    result = await regenerateWiring(env, {
      idea: spec.idea || robotics.title,
      platform: platformLabel,
      components: components.map((c) => ({ name: c.name, category: c.category, purpose: c.purpose })),
      diagramJson: wiring!.diagram_json!,
      partDefs,
      mode,
      issues,
    });
  }

  if (!result) return json({ error: 'generation_failed' }, { status: 502 });

  await saveWiring(env.DB, roboticsId, { diagramJson: result.diagramJson, notes: result.notes });
  // Persist the beginner-friendly guide (when we generated one) alongside the spec.
  if (guide) {
    await mergeSpec(env.DB, roboticsId, { wiringGuide: guide }).catch(() => undefined);
  }
  // Provision any newly-referenced modules so they render with real pins/labels.
  await resolveMissingParts(env, result.diagramJson, spec.idea || robotics.title).catch(() => undefined);

  const newTypes = parseDiagram(result.diagramJson).parts.map((p) => p.type);
  const newDefs = await getPartsByTypes(env.DB, newTypes).catch(() => ({}));

  return json({ ok: true, diagramJson: result.diagramJson, notes: result.notes, partDefs: newDefs, guide });
}
