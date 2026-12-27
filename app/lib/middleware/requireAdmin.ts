/**
 * app/lib/middleware/requireAdmin.ts
 *
 * Super admin role gate.
 * Must be called AFTER requireAuth — it accepts the SessionUser returned by requireAuth.
 * Throws a 403 Response if the user does not have role='superadmin'.
 * Also writes an audit event for every access attempt (success or failure).
 */

import { writeAuditEvent } from '~/lib/db/client';
import type { SessionUser } from 'load-context';

function forbidden(requestId: string): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: 'forbidden',
        message: 'Super admin access required',
        requestId,
      },
    }),
    { status: 403, headers: { 'Content-Type': 'application/json' } },
  );
}

/**
 * Assert that the authenticated user is a superadmin.
 * Logs the access attempt to audit_events and throws 403 if not authorized.
 */
export async function requireAdmin(
  user: SessionUser,
  db: D1Database,
  requestId: string,
  ip: string | null = null,
): Promise<void> {
  const isAdmin = user.role === 'superadmin';

  await writeAuditEvent({
    db,
    actorUserId: user.id,
    entityType: 'admin',
    entityId: null,
    action: isAdmin ? 'admin_access_granted' : 'admin_access_denied',
    metadata: { requestId },
    ip,
  });

  if (!isAdmin) throw forbidden(requestId);
}
