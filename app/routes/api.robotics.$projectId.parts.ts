/**
 * POST /api/robotics/:projectId/parts — agentic part provisioning.
 * :projectId is the robotics project id (rob_*).
 *
 * Body:
 *   { "resolveWiring": true }            → resolve every unknown part in the current wiring
 *   { "resolve": [{ "type": "mod-x", "name": "Some Module" }] }  → resolve specific parts
 *
 * GET /api/robotics/:projectId/parts?types=a,b,c → return known definitions for those types.
 *
 * Missing parts are synthesized (LLM), grounded from the internet, and persisted to the
 * shared parts library so they're learned once and reused everywhere.
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { json } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';
import { getRoboticsProject, getLatestWiring } from '~/lib/robotics/service';
import { normalizePlatform, type RoboticsSpec } from '~/lib/robotics/types';
import { getPartsByTypes } from '~/lib/robotics/parts';
import { resolveMissingParts, resolvePart } from '~/lib/robotics/part-foundry.server';

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const roboticsId = params.projectId ?? '';

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const robotics = await getRoboticsProject(env.DB, roboticsId);
  if (!robotics || robotics.user_id !== user.id || robotics.status === 'deleted') {
    return json({ error: 'not_found' }, { status: 404 });
  }

  const url = new URL(request.url);
  const types = (url.searchParams.get('types') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const parts = types.length > 0 ? await getPartsByTypes(env.DB, types) : {};
  return json({ parts });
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
    await rateLimit(env.SESSIONS, 'robotics-parts', user.id, { max: 30, windowSecs: 60 }, requestId);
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
  const context_ = `${spec.idea || robotics.title} · platform=${normalizePlatform(robotics.target_platform)}`;

  const body = await request
    .json<{ resolveWiring?: boolean; resolve?: Array<{ type?: string; name?: string }> }>()
    .catch(() => ({}) as { resolveWiring?: boolean; resolve?: Array<{ type?: string; name?: string }> });

  const resolved = [] as unknown[];

  if (Array.isArray(body.resolve) && body.resolve.length > 0) {
    for (const item of body.resolve.slice(0, 12)) {
      const name = item.name || item.type || '';
      if (!name) continue;
      const def = await resolvePart(env, { type: item.type, name, context: context_ }).catch(() => null);
      if (def) resolved.push(def);
    }
  } else if (body.resolveWiring) {
    const wiring = await getLatestWiring(env.DB, roboticsId).catch(() => null);
    if (wiring?.diagram_json) {
      const defs = await resolveMissingParts(env, wiring.diagram_json, context_).catch(() => []);
      resolved.push(...defs);
    }
  }

  return json({ resolved, count: resolved.length });
}
