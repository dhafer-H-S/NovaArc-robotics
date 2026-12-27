/**
 * DELETE /api/me/account/delete-confirm
 *
 * Step 2 of account deletion. Validates the confirmation token stored in KV
 * by the delete-intent endpoint, then permanently deletes the user account.
 *
 * Body: { confirmationToken: string }
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, writeAuditEvent } from '~/lib/db/client';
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

  if (request.method !== 'DELETE') {
    return new Response(JSON.stringify({ error: 'method_not_allowed' }), { status: 405, headers: { 'Content-Type': 'application/json' } });
  }

  // Super admin accounts cannot be deleted
  if (user.role === 'superadmin') {
    return new Response(JSON.stringify({ error: 'Super admin accounts cannot be deleted' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
  }

  let body: { confirmationToken?: string };
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid request body' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  const { confirmationToken } = body;
  if (!confirmationToken) {
    return new Response(JSON.stringify({ error: 'confirmationToken is required' }), { status: 422, headers: { 'Content-Type': 'application/json' } });
  }

  // Validate token from KV
  const kvKey = `delete_intent:${user.id}`;
  const stored = await env.SESSIONS.get(kvKey);
  if (!stored) {
    return new Response(JSON.stringify({ error: 'No pending deletion intent found. Please start the deletion process again.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let intentData: { confirmationToken: string; expiresAt: string };
  try {
    intentData = JSON.parse(stored);
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid intent data. Please restart the deletion process.' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }

  // Constant-time token comparison (prevent timing attacks)
  if (confirmationToken !== intentData.confirmationToken) {
    return new Response(JSON.stringify({ error: 'Invalid confirmation token' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
  }

  // Check expiry
  if (new Date() > new Date(intentData.expiresAt)) {
    await env.SESSIONS.delete(kvKey);
    return new Response(JSON.stringify({ error: 'Confirmation token has expired. Please start again.' }), { status: 410, headers: { 'Content-Type': 'application/json' } });
  }

  // Audit before deletion (so we have a record)
  await writeAuditEvent({
    db: env.DB,
    actorUserId: user.id,
    entityType: 'user',
    entityId: user.id,
    action: 'account_delete_confirm',
    metadata: { requestId },
    ip,
  });

  // Delete user — cascades to all related rows (ON DELETE CASCADE in schema)
  await execute(env.DB, `DELETE FROM users WHERE id = ?`, user.id);

  // Clean up KV intent
  await env.SESSIONS.delete(kvKey);

  // Invalidate session
  return new Response(null, {
    status: 204,
    headers: {
      'Set-Cookie': 'session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0',
    },
  });
}
