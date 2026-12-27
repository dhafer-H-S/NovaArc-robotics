/**
 * POST/GET /api/impersonate/stop — end "view as user" impersonation.
 *
 * Clears the na_impersonate cookie. Deliberately does NOT require admin: while
 * impersonating, the effective session is the target (a normal user), so the
 * exit control must work off the real session cookie. Clearing the cookie is
 * harmless for anyone who isn't actually impersonating.
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { redirect } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { writeAuditEvent } from '~/lib/db/client';
import { getRealAuthUser, clearImpersonationCookie } from '~/lib/middleware/auth';
import { getClientIp } from '~/lib/middleware/rateLimit';

async function stopImpersonation(request: Request, context: ActionFunctionArgs['context']) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  // best-effort audit with the REAL admin identity behind the impersonation
  const admin = await getRealAuthUser(request, env, requestId);

  if (admin) {
    await writeAuditEvent({
      db: env.DB,
      actorUserId: admin.id,
      entityType: 'user',
      entityId: null,
      action: 'impersonation_stopped',
      metadata: { requestId },
      ip,
    }).catch(() => undefined);
  }

  const destination = admin?.role === 'superadmin' ? '/admin/users' : '/';

  return redirect(destination, {
    headers: { 'Set-Cookie': clearImpersonationCookie() },
  });
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  return stopImpersonation(request, context);
}

export async function action({ request, context }: ActionFunctionArgs) {
  return stopImpersonation(request, context);
}
