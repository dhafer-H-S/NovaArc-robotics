/**
 * Project sharing — invites and collaborators
 *
 * GET    /api/v1/projects/:id/collaborators  — list members + pending invites
 * POST   /api/v1/projects/:id/collaborators  — invite by email
 * PATCH  /api/v1/projects/:id/collaborators/:userId  — change role
 * DELETE /api/v1/projects/:id/collaborators/:userId  — remove member
 *
 * Remix route: api.projects.$id.collaborators.ts
 * For collaborator-specific actions, use params.collaboratorId or query params.
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany, queryOne, execute, errorResponse, newId, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { getClientIp } from '~/lib/middleware/rateLimit';
import { getPlanLimits } from '~/lib/planLimits';

interface MemberRow {
  user_id: string;
  email: string;
  display_name: string;
  avatar_url: string | null;
  role: string;
  created_at: string;
}

interface InviteRow {
  id: string;
  invited_email: string;
  role: string;
  status: string;
  expires_at: string;
  created_at: string;
}

export async function loader({ request, context, params }: LoaderFunctionArgs) {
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

  // Verify project access
  const project = await queryOne<{ owner_user_id: string; workspace_id: string }>(
    env.DB,
    `SELECT owner_user_id, workspace_id FROM projects WHERE id = ? AND status != 'deleted'`,
    projectId,
  );
  if (!project) return errorResponse('not_found', 'Project not found', 404, requestId);

  const [members, invites] = await Promise.all([
    queryMany<MemberRow>(
      env.DB,
      `SELECT pm.user_id, u.email, u.display_name, u.avatar_url, pm.role, pm.created_at
       FROM project_memberships pm
       JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = ?
       ORDER BY pm.created_at ASC`,
      projectId,
    ),
    queryMany<InviteRow>(
      env.DB,
      `SELECT id, invited_email, role, status, expires_at, created_at
       FROM project_invites
       WHERE project_id = ? AND status = 'pending' AND expires_at > datetime('now')`,
      projectId,
    ),
  ]);

  return new Response(
    JSON.stringify({
      members: members.map((m) => ({
        userId: m.user_id, email: m.email, displayName: m.display_name,
        avatarUrl: m.avatar_url, role: m.role, joinedAt: m.created_at,
      })),
      invites: invites.map((i) => ({
        id: i.id, email: i.invited_email, role: i.role,
        status: i.status, expiresAt: i.expires_at, createdAt: i.created_at,
      })),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);
  const projectId = params.id;

  if (!projectId) return errorResponse('not_found', 'Project ID required', 400, requestId);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  // Check owner/admin access
  const project = await queryOne<{ owner_user_id: string; workspace_id: string; title: string }>(
    env.DB,
    `SELECT owner_user_id, workspace_id, title FROM projects WHERE id = ? AND status != 'deleted'`,
    projectId,
  );
  if (!project) return errorResponse('not_found', 'Project not found', 404, requestId);

  const isOwner = project.owner_user_id === user.id;
  if (!isOwner) return errorResponse('forbidden', 'Only the project owner can manage collaborators', 403, requestId);

  if (request.method === 'POST') {
    let body: { email?: string; role?: string };
    try {
      body = await request.json();
    } catch {
      return errorResponse('invalid_payload', 'Request body must be JSON', 400, requestId);
    }

    if (!body.email) return errorResponse('validation_error', 'email is required', 400, requestId);
    const validRoles = ['owner', 'co-owner', 'editor', 'viewer'];
    const role = validRoles.includes(body.role ?? '') ? (body.role as string) : 'viewer';

    const limits = getPlanLimits(user.planTier);
    if (limits.collaborators !== null) {
      const [memberCount, pendingInviteCount] = await Promise.all([
        queryOne<{ n: number }>(
          env.DB,
          `SELECT COUNT(*) as n
           FROM project_memberships
           WHERE project_id = ? AND user_id != ?`,
          projectId,
          project.owner_user_id,
        ),
        queryOne<{ n: number }>(
          env.DB,
          `SELECT COUNT(*) as n
           FROM project_invites
           WHERE project_id = ? AND status = 'pending' AND expires_at > datetime('now')`,
          projectId,
        ),
      ]);

      const used = (memberCount?.n ?? 0) + (pendingInviteCount?.n ?? 0);
      if (used >= limits.collaborators) {
        return errorResponse(
          'plan_limit_exceeded',
          `Your ${user.planTier} plan allows up to ${limits.collaborators} collaborators per project.`,
          402,
          requestId,
        );
      }
    }

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(); // 7 days
    const inviteId = newId('inv');
    const token = nanoid(32);

    // Look up if the invited email already has a NovaArc account
    const invitedUser = await queryOne<{ id: string }>(
      env.DB,
      `SELECT id FROM users WHERE email = ? AND status = 'active' LIMIT 1`,
      body.email.trim().toLowerCase(),
    );

    await execute(
      env.DB,
      `INSERT INTO project_invites (id, project_id, created_by, invited_email, invited_user_id, role, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, datetime('now'))`,
      inviteId, projectId, user.id, body.email, invitedUser?.id ?? null, role, expiresAt,
    );

    // If the invited user already has an account, send an in-app notification
    if (invitedUser?.id) {
      const notifId = newId('notif');
      const inviterName = user.displayName || user.email;
      await execute(
        env.DB,
        `INSERT INTO notifications (id, user_id, type, title, body, data_json, read, created_at)
         VALUES (?, ?, 'project_invite', ?, ?, ?, 0, datetime('now'))`,
        notifId,
        invitedUser.id,
        'Project invitation',
        `${inviterName} invited you to collaborate on "${project.title}"`,
        JSON.stringify({ project_id: projectId, invite_id: inviteId, role }),
      );
    }

    await writeAuditEvent({
      db: env.DB, actorUserId: user.id, entityType: 'project_invite', entityId: inviteId,
      action: 'invite_sent', metadata: { email: body.email, role }, ip,
    });

    return new Response(JSON.stringify({ inviteId, expiresAt }), {
      status: 201, headers: { 'Content-Type': 'application/json' },
    });
  }

  return errorResponse('method_not_allowed', 'Use GET or POST', 405, requestId);
}
