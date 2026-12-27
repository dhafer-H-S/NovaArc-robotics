/**
 * PATCH  /api/projects/:id/collaborators/:userId — update a collaborator's role
 * DELETE /api/projects/:id/collaborators/:userId — remove a collaborator
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { getClientIp } from '~/lib/middleware/rateLimit';

const VALID_ROLES = ['viewer', 'commenter', 'editor'];

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);
  const method = request.method.toUpperCase();

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id: projectId, userId: targetUserId } = params;
  if (!projectId || !targetUserId) return errorResponse('not_found', 'Not found', 404, requestId);

  const project = await queryOne<{ owner_id: string }>(
    env.DB,
    `SELECT owner_id FROM projects WHERE id = ?`,
    projectId,
  );
  if (!project) {
    return errorResponse('not_found', 'Project not found', 404, requestId);
  }

  if (project.owner_id !== user.id && user.role !== 'superadmin') {
    return errorResponse('forbidden', 'Only the owner can manage collaborators', 403, requestId);
  }

  if (targetUserId === user.id) {
    return errorResponse('invalid_state', 'Cannot modify your own membership', 400, requestId);
  }

  const membership = await queryOne<{ id: string; role: string }>(
    env.DB,
    `SELECT id, role FROM project_memberships WHERE project_id = ? AND user_id = ?`,
    projectId, targetUserId,
  );
  if (!membership) {
    return errorResponse('not_found', 'User is not a collaborator on this project', 404, requestId);
  }

  if (method === 'DELETE') {
    await execute(
      env.DB,
      `DELETE FROM project_memberships WHERE project_id = ? AND user_id = ?`,
      projectId, targetUserId,
    );

    await writeAuditEvent({
      db: env.DB,
      actorUserId: user.id,
      entityType: 'project',
      entityId: projectId!,
      action: 'project.collaborator_removed',
      metadata: { removedUserId: targetUserId },
      ip,
    });

    return new Response(JSON.stringify({ removed: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  if (method === 'PATCH') {
    const body = await request.json<{ role: string }>().catch(() => null);
    if (!body?.role || !VALID_ROLES.includes(body.role)) {
      return errorResponse('invalid_payload', `role must be one of: ${VALID_ROLES.join(', ')}`, 400, requestId);
    }

    await execute(
      env.DB,
      `UPDATE project_memberships SET role = ?, updated_at = datetime('now') WHERE project_id = ? AND user_id = ?`,
      body.role, projectId, targetUserId,
    );

    await writeAuditEvent({
      db: env.DB,
      actorUserId: user.id,
      entityType: 'project',
      entityId: projectId!,
      action: 'project.collaborator_role_changed',
      metadata: { targetUserId, oldRole: membership.role, newRole: body.role },
      ip,
    });

    return new Response(JSON.stringify({ updated: true, role: body.role }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  return errorResponse('method_not_allowed', 'Use PATCH or DELETE', 405, requestId);
}
