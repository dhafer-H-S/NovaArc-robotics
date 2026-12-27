/**
 * POST /api/projects/:id/leave — leave a project (non-owner only)
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { getClientIp } from '~/lib/middleware/rateLimit';

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id } = params;
  if (!id) return errorResponse('not_found', 'Not found', 404, requestId);
  const project = await queryOne<{ owner_id: string }>(
    env.DB,
    `SELECT owner_id FROM projects WHERE id = ?`,
    id,
  );
  if (!project) {
    return errorResponse('not_found', 'Project not found', 404, requestId);
  }

  if (project.owner_id === user.id) {
    return errorResponse('invalid_state', 'Owners cannot leave their own project. Transfer ownership first.', 400, requestId);
  }

  const membership = await queryOne<{ id: string }>(
    env.DB,
    `SELECT id FROM project_memberships WHERE project_id = ? AND user_id = ?`,
    id, user.id,
  );
  if (!membership) {
    return errorResponse('not_found', 'You are not a member of this project', 404, requestId);
  }

  await execute(
    env.DB,
    `DELETE FROM project_memberships WHERE project_id = ? AND user_id = ?`,
    id, user.id,
  );

  await writeAuditEvent({
    db: env.DB,
    actorUserId: user.id,
    entityType: 'project',
    entityId: id!,
    action: 'project.member_left',
    metadata: { userId: user.id },
    ip,
  });

  return new Response(JSON.stringify({ left: true }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
