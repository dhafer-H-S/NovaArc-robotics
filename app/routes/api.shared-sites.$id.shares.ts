/**
 * POST /api/shared-sites/:id/shares — create a share link or email invite for a shared site
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, newId } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit, getClientIp } from '~/lib/middleware/rateLimit';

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
    await rateLimit(env.SESSIONS, 'shared_site_share', user.id, { max: 20, windowSecs: 3600 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id } = params;
  if (!id) return errorResponse('not_found', 'Not found', 404, requestId);

  const membership = await queryOne<{ role: string }>(
    env.DB,
    `SELECT role FROM shared_site_members WHERE shared_site_id = ? AND user_id = ?`,
    id, user.id,
  );
  if (!membership || !['owner', 'editor'].includes(membership.role)) {
    return errorResponse('forbidden', 'Only owners and editors can share', 403, requestId);
  }

  const body = await request
    .json<{ type: string; email?: string; role?: string }>()
    .catch(() => null);

  if (!body?.type || !['link', 'email'].includes(body.type)) {
    return errorResponse('invalid_payload', 'type must be "link" or "email"', 400, requestId);
  }

  const role = body.role ?? 'viewer';

  if (body.type === 'link') {
    const shareToken = nanoid(24);
    const shareUrl = `https://app.novaarc.dev/share/s/${id}/${shareToken}`;
    return new Response(JSON.stringify({ shareUrl, shareToken, type: 'link', role }), {
      status: 201, headers: { 'Content-Type': 'application/json' },
    });
  }

  // Email invite
  if (!body.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
    return errorResponse('validation_error', 'A valid email is required for email shares', 400, requestId);
  }

  const memberId = newId('ssm');
  const inviteToken = nanoid(32);
  const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();

  // Record pending invite (reuse shared_site_members with status field conceptually)
  await execute(
    env.DB,
    `INSERT INTO shared_site_members (id, shared_site_id, user_id, role, created_at)
     SELECT ?, ?, u.id, ?, datetime('now')
     FROM users u WHERE u.email = ?
     ON CONFLICT DO NOTHING`,
    memberId, id, role, body.email.toLowerCase(),
  );

  const acceptUrl = `https://app.novaarc.dev/shared-sites/${id}/join?token=${inviteToken}`;

  return new Response(
    JSON.stringify({ email: body.email, role, expiresAt, acceptUrl }),
    { status: 201, headers: { 'Content-Type': 'application/json' } },
  );
}
