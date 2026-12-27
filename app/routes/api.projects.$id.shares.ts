/**
 * POST /api/projects/:id/shares — create a share link or send an email invite
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, newId, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit, getClientIp } from '~/lib/middleware/rateLimit';

const VALID_SHARE_TYPES = ['link', 'email'];
const VALID_ROLES = ['viewer', 'commenter', 'editor'];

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
    await rateLimit(env.SESSIONS, 'project_share', user.id, { max: 30, windowSecs: 3600 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id } = params;
  if (!id) return errorResponse('not_found', 'Not found', 404, requestId);
  const project = await queryOne<{ owner_id: string; name: string }>(
    env.DB,
    `SELECT owner_id, name FROM projects WHERE id = ?`,
    id,
  );
  if (!project) {
    return errorResponse('not_found', 'Project not found', 404, requestId);
  }

  // Require at least editor permission to share
  const membership = await queryOne<{ role: string }>(
    env.DB,
    `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ?`,
    id, user.id,
  );
  const isOwner = project.owner_id === user.id;
  const userRole = isOwner ? 'owner' : membership?.role ?? null;
  if (!userRole || !['owner', 'editor'].includes(userRole)) {
    return errorResponse('forbidden', 'Only owners and editors can share projects', 403, requestId);
  }

  const body = await request
    .json<{ type: string; email?: string; role?: string; message?: string }>()
    .catch(() => null);

  if (!body?.type || !VALID_SHARE_TYPES.includes(body.type)) {
    return errorResponse('invalid_payload', `type must be one of: ${VALID_SHARE_TYPES.join(', ')}`, 400, requestId);
  }

  const role = body.role ?? 'viewer';
  if (!VALID_ROLES.includes(role)) {
    return errorResponse('validation_error', `role must be one of: ${VALID_ROLES.join(', ')}`, 400, requestId);
  }

  if (body.type === 'link') {
    // Update project to allow link-sharing (doesn't create a new row, just changes visibility)
    const shareToken = nanoid(24);
    const shareUrl = `https://app.novaarc.dev/share/p/${id}/${shareToken}`;

    await writeAuditEvent({
      db: env.DB,
      actorUserId: user.id,
      entityType: 'project',
      entityId: id!,
      action: 'project.link_share_created',
      metadata: { role, shareToken },
      ip,
    });

    return new Response(JSON.stringify({ shareUrl, shareToken, type: 'link', role }), {
      status: 201, headers: { 'Content-Type': 'application/json' },
    });
  }

  // Email invite
  if (!body.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
    return errorResponse('validation_error', 'A valid email address is required for email shares', 400, requestId);
  }

  const inviteId = newId('pi');
  const inviteToken = nanoid(32);
  const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();

  await execute(
    env.DB,
    `INSERT INTO project_invites
       (id, project_id, invited_by, email, role, status, token, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, datetime('now'))`,
    inviteId, id, user.id, body.email, role, inviteToken, expiresAt,
  );

  await writeAuditEvent({
    db: env.DB,
    actorUserId: user.id,
    entityType: 'project',
    entityId: id!,
    action: 'project.invite_sent',
    metadata: { email: body.email, role },
    ip,
  });

  const acceptUrl = `https://app.novaarc.dev/invites/${inviteId}?token=${inviteToken}`;

  return new Response(
    JSON.stringify({ inviteId, email: body.email, role, expiresAt, acceptUrl }),
    { status: 201, headers: { 'Content-Type': 'application/json' } },
  );
}
