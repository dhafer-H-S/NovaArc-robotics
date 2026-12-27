/**
 * POST /api/project-invites/:id/respond — accept or reject a project invite
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, newId, writeAuditEvent } from '~/lib/db/client';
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
  const body = await request.json<{ action: string; token?: string }>().catch(() => null);

  if (!body?.action || !['accept', 'reject'].includes(body.action)) {
    return errorResponse('invalid_payload', 'action must be "accept" or "reject"', 400, requestId);
  }

  const invite = await queryOne<{
    id: string;
    project_id: string;
    email: string;
    role: string;
    status: string;
    token: string;
    expires_at: string | null;
  }>(
    env.DB,
    `SELECT id, project_id, email, role, status, token, expires_at
     FROM project_invites WHERE id = ?`,
    id,
  );

  if (!invite) {
    return errorResponse('not_found', 'Invite not found', 404, requestId);
  }

  if (invite.status !== 'pending') {
    return errorResponse('conflict', `Invite already ${invite.status}`, 409, requestId);
  }

  // Token validation (used for email-link flows)
  if (body.token && body.token !== invite.token) {
    return errorResponse('forbidden', 'Invalid invite token', 403, requestId);
  }

  // Verify email matches user (unless superadmin)
  if (user.email && invite.email && user.email.toLowerCase() !== invite.email.toLowerCase() && user.role !== 'superadmin') {
    return errorResponse('forbidden', 'This invite was sent to a different email address', 403, requestId);
  }

  // Check expiry
  if (invite.expires_at && new Date(invite.expires_at) < new Date()) {
    await execute(env.DB, `UPDATE project_invites SET status = 'expired' WHERE id = ?`, id);
    return errorResponse('gone', 'Invite has expired', 410, requestId);
  }

  const newStatus = body.action === 'accept' ? 'accepted' : 'rejected';

  await execute(
    env.DB,
    `UPDATE project_invites SET status = ?, updated_at = datetime('now') WHERE id = ?`,
    newStatus, id,
  );

  if (body.action === 'accept') {
    // Add to project_memberships
    const existingMembership = await queryOne<{ id: string }>(
      env.DB,
      `SELECT id FROM project_memberships WHERE project_id = ? AND user_id = ?`,
      invite.project_id, user.id,
    );

    if (!existingMembership) {
      await execute(
        env.DB,
        `INSERT INTO project_memberships (id, project_id, user_id, role, invite_status, created_at)
         VALUES (?, ?, ?, ?, 'accepted', datetime('now'))`,
        newId('pm'), invite.project_id, user.id, invite.role,
      );
    }

    await writeAuditEvent({
      db: env.DB,
      actorUserId: user.id,
      entityType: 'project',
      entityId: invite.project_id,
      action: 'project.invite_accepted',
      metadata: { inviteId: id, role: invite.role },
      ip,
    });
  }

  return new Response(JSON.stringify({ responded: true, status: newStatus }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
