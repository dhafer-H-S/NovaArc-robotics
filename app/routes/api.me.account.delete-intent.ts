/**
 * POST /api/v1/me/account/delete-intent
 *
 * Creates an account deletion intent (soft step 1 of 2).
 * Writes an audit event and returns a confirmation token.
 * Actual deletion is performed by a separate confirmed DELETE endpoint
 * (not implemented here — requires separate confirmation flow).
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { errorResponse, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { getClientIp } from '~/lib/middleware/rateLimit';

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  if (request.method !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  // Super admin accounts cannot be deleted
  if (user.role === 'superadmin') {
    return errorResponse('forbidden', 'Super admin accounts cannot be deleted', 403, requestId);
  }

  const confirmationToken = nanoid(32);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(); // 24h

  // Store confirmation token in KV (24h TTL)
  await env.SESSIONS.put(
    `delete_intent:${user.id}`,
    JSON.stringify({ confirmationToken, expiresAt }),
    { expirationTtl: 24 * 60 * 60 },
  );

  await writeAuditEvent({
    db: env.DB,
    actorUserId: user.id,
    entityType: 'user',
    entityId: user.id,
    action: 'account_delete_intent',
    metadata: { requestId },
    ip,
  });

  return new Response(
    JSON.stringify({
      message: 'Deletion intent recorded. Confirm within 24 hours.',
      expiresAt,
      // In a real flow, we would email the confirmation token, not return it directly.
      // Returning it here for development/demo purposes.
      confirmationToken,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
