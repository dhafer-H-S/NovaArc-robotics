/**
 * GET /api/projects/:id/activity — paginated audit log for a project
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, queryMany, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id } = params;
  if (!id) return errorResponse('not_found', 'Not found', 404, requestId);

  // Verify access: owner or member
  const project = await queryOne<{ owner_id: string }>(
    env.DB,
    `SELECT owner_id FROM projects WHERE id = ?`,
    id,
  );
  if (!project) {
    return errorResponse('not_found', 'Project not found', 404, requestId);
  }

  if (project.owner_id !== user.id && user.role !== 'superadmin') {
    const membership = await queryOne<{ id: string }>(
      env.DB,
      `SELECT id FROM project_memberships WHERE project_id = ? AND user_id = ?`,
      id, user.id,
    );
    if (!membership) {
      return errorResponse('forbidden', 'Access denied', 403, requestId);
    }
  }

  const url = new URL(request.url);
  const page = Math.max(1, Number(url.searchParams.get('page') ?? 1));
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') ?? 20)));
  const offset = (page - 1) * limit;

  const rows = await queryMany<{
    id: string;
    actor_user_id: string;
    action: string;
    metadata: string | null;
    ip_address: string | null;
    created_at: string;
    actor_name: string | null;
  }>(
    env.DB,
    `SELECT ae.id, ae.actor_user_id, ae.action, ae.metadata, ae.ip_address, ae.created_at,
            u.display_name as actor_name
     FROM audit_events ae LEFT JOIN users u ON u.id = ae.actor_user_id
     WHERE ae.entity_type = 'project' AND ae.entity_id = ?
     ORDER BY ae.created_at DESC LIMIT ? OFFSET ?`,
    id, limit + 1, offset,
  );

  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();

  return new Response(
    JSON.stringify({
      items: rows.map((e) => ({
        id: e.id,
        actorUserId: e.actor_user_id,
        actorName: e.actor_name,
        action: e.action,
        createdAt: e.created_at,
      })),
      hasMore,
      page,
      limit,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
