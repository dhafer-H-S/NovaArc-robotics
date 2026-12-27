/**
 * POST /api/admin/impersonate — start "view as user" impersonation.
 *
 * Super-admin only. Sets the na_impersonate cookie so requireAuth resolves the
 * target user for every subsequent request (projects, chats, workbench, etc.),
 * exactly as if that user were signed in. Uses requireRealAuth so an admin who
 * is already impersonating can still authorize as themselves.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { redirect } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, writeAuditEvent } from '~/lib/db/client';
import { requireRealAuth, buildImpersonationCookie } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';

/** Direct GET is not an impersonation action — bounce back to the users page. */
export async function loader() {
  return redirect('/admin/users');
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  let admin;

  try {
    admin = await requireRealAuth(request, env, requestId);
    await requireAdmin(admin, env.DB, requestId, ip);
  } catch (r) {
    if (r instanceof Response) {
      return r.status === 401 ? redirect('/login') : r;
    }

    throw r;
  }

  const formData = await request.formData();
  const targetUserId = String(formData.get('userId') ?? '').trim();

  // no-op requests (missing id or self) just bounce back to the admin list
  if (!targetUserId || targetUserId === admin.id) {
    return redirect('/admin/users');
  }

  const target = await queryOne<{ id: string; status: string }>(
    env.DB,
    `SELECT id, status FROM users WHERE id = ?`,
    targetUserId,
  );

  if (!target || target.status !== 'active') {
    return redirect('/admin/users');
  }

  await writeAuditEvent({
    db: env.DB,
    actorUserId: admin.id,
    entityType: 'user',
    entityId: targetUserId,
    action: 'impersonation_started',
    metadata: { requestId },
    ip,
  }).catch(() => undefined);

  // land in the user's app view with impersonation active
  return redirect('/', {
    headers: { 'Set-Cookie': buildImpersonationCookie(targetUserId) },
  });
}
