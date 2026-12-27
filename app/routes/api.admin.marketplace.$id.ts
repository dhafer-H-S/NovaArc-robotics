/**
 * api.admin.marketplace.$id.ts
 * POST — approve or reject a marketplace listing (admin only)
 *        body: { intent: 'approve' | 'reject', reason?: string }
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { jsonResponse, errorResponse, execute, queryOne, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  if (request.method !== 'POST') return errorResponse('method_not_allowed', 'Method not allowed.', 405, requestId);

  let user;
  try { user = await requireAuth(request, env, requestId); }
  catch (r) { return r as Response; }
  try { await requireAdmin(user, env.DB, requestId, ip); }
  catch (r) { return r as Response; }

  const listingId = params.id ?? '';
  if (!listingId) return errorResponse('bad_request', 'Listing ID is required.', 400, requestId);

  const listing = await queryOne<{ id: string; status: string }>(env.DB,
    `SELECT id, status FROM marketplace_listings WHERE id = ?`, listingId);
  if (!listing) return errorResponse('not_found', 'Listing not found.', 404, requestId);
  if (listing.status !== 'pending') return errorResponse('conflict', `Listing is already ${listing.status}.`, 409, requestId);

  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; }
  catch { return errorResponse('bad_request', 'Invalid JSON body.', 400, requestId); }

  const intent = String(body.intent ?? '').trim();

  if (intent === 'approve') {
    const now = new Date().toISOString();
    await execute(env.DB,
      `UPDATE marketplace_listings SET status='approved', approved_at=?, updated_at=? WHERE id=?`,
      now, now, listingId);
    await writeAuditEvent({
      db: env.DB, actorUserId: user.id, ip, action: 'marketplace.approve',
      entityType: 'listing', entityId: listingId, metadata: {},
    });
    return jsonResponse({ status: 'approved' });
  }

  if (intent === 'reject') {
    const reason = String(body.reason ?? '').trim().slice(0, 500);
    const now = new Date().toISOString();
    await execute(env.DB,
      `UPDATE marketplace_listings SET status='rejected', reject_reason=?, updated_at=? WHERE id=?`,
      reason || null, now, listingId);
    await writeAuditEvent({
      db: env.DB, actorUserId: user.id, ip, action: 'marketplace.reject',
      entityType: 'listing', entityId: listingId, metadata: { reason: reason || null },
    });
    return jsonResponse({ status: 'rejected' });
  }

  return errorResponse('bad_request', `Unknown intent: ${intent}`, 400, requestId);
}
