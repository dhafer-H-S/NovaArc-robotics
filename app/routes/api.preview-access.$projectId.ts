/**
 * /api/preview-access/:projectId
 *
 * GET    — check if an access code is set, return { protected: boolean }
 * POST   — set or regenerate access code, return { code: string }
 * DELETE — remove access code (make preview public again)
 *
 * All methods require the caller to be the project owner.
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

function kvKey(projectId: string) {
  return `preview_access:${projectId}`;
}

async function requireOwner(
  request: Request,
  env: Env,
  projectId: string,
  requestId: string,
) {
  const user = await requireAuth(request, env, requestId);
  const project = await queryOne<{ owner_user_id: string; status: string }>(
    env.DB,
    `SELECT owner_user_id, status FROM projects WHERE id = ?`,
    projectId,
  );
  if (!project || project.status === 'deleted') {
    throw errorResponse('not_found', 'Project not found', 404, requestId);
  }
  if (project.owner_user_id !== user.id) {
    throw errorResponse('forbidden', 'Only the project owner can manage preview access', 403, requestId);
  }
  return user;
}

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);
  const { projectId } = params;
  if (!projectId) return errorResponse('not_found', 'Project ID required', 400, requestId);

  try {
    await requireOwner(request, env, projectId, requestId);
  } catch (r) {
    return r as Response;
  }

  const existing = await env.SESSIONS.get(kvKey(projectId));
  return new Response(JSON.stringify({ protected: existing !== null }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);
  const { projectId } = params;
  if (!projectId) return errorResponse('not_found', 'Project ID required', 400, requestId);

  try {
    await requireOwner(request, env, projectId, requestId);
  } catch (r) {
    return r as Response;
  }

  if (request.method === 'DELETE') {
    await env.SESSIONS.delete(kvKey(projectId));
    return new Response(JSON.stringify({ ok: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  if (request.method === 'POST') {
    // Generate a short, human-friendly 6-char alphanumeric code
    const code = nanoid(6).toUpperCase();
    // Store for 1 year (or until explicitly deleted)
    await env.SESSIONS.put(kvKey(projectId), JSON.stringify({ code }), {
      expirationTtl: 365 * 24 * 60 * 60,
    });
    return new Response(JSON.stringify({ code }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  return errorResponse('method_not_allowed', 'Use GET, POST, or DELETE', 405, requestId);
}
