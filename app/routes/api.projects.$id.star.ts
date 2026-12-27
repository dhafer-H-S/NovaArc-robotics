/**
 * Project starring/unstarring
 *
 * POST   /api/v1/projects/:id/star    — star a project
 * DELETE /api/v1/projects/:id/star    — unstar a project
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const projectId = params.id;

  if (!projectId) return errorResponse('not_found', 'Project ID required', 400, requestId);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const method = request.method.toUpperCase();
  if (method === 'POST' || method === 'PUT') {
    await execute(
      env.DB,
      `INSERT INTO project_interactions (project_id, user_id, is_starred, starred_at, created_at)
       VALUES (?, ?, 1, datetime('now'), datetime('now'))
       ON CONFLICT(project_id, user_id) DO UPDATE SET is_starred = 1, starred_at = datetime('now')`,
      projectId, user.id,
    );
  } else if (method === 'DELETE') {
    await execute(
      env.DB,
      `INSERT INTO project_interactions (project_id, user_id, is_starred, created_at)
       VALUES (?, ?, 0, datetime('now'))
       ON CONFLICT(project_id, user_id) DO UPDATE SET is_starred = 0, starred_at = NULL`,
      projectId, user.id,
    );
  } else {
    return errorResponse('method_not_allowed', 'Use PUT/POST to star, DELETE to unstar', 405, requestId);
  }

  return new Response(JSON.stringify({ ok: true }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
