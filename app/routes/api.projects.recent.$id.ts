/**
 * DELETE /api/projects/recent/:id — remove a single project from recency history
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'DELETE') {
    return errorResponse('method_not_allowed', 'Use DELETE', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id } = params;
  if (!id) return errorResponse('not_found', 'Not found', 404, requestId);

  const interaction = await queryOne<{ project_id: string }>(
    env.DB,
    `SELECT project_id FROM project_interactions WHERE project_id = ? AND user_id = ?`,
    id, user.id,
  );
  if (!interaction) {
    return errorResponse('not_found', 'Project not in recent history', 404, requestId);
  }

  await execute(
    env.DB,
    `UPDATE project_interactions SET last_viewed_at = NULL WHERE project_id = ? AND user_id = ?`,
    id, user.id,
  );

  return new Response(JSON.stringify({ removed: true }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
