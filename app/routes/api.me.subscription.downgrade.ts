/**
 * POST /api/me/subscription/downgrade — schedule plan downgrade/cancellation at next renewal
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { getClientIp } from '~/lib/middleware/rateLimit';

export async function action({ request, context }: ActionFunctionArgs) {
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

  const body = await request
    .json<{ targetPlan?: string; cancelImmediately?: boolean }>()
    .catch(() => null);

  const sub = await queryOne<{
    tier: string;
    next_refill_at: string | null;
    downgrade_scheduled_at: string | null;
  }>(
    env.DB,
    `SELECT tier, next_refill_at, downgrade_scheduled_at FROM subscriptions WHERE user_id = ?`,
    user.id,
  );

  if (!sub) {
    return errorResponse('not_found', 'Subscription not found', 404, requestId);
  }
  if (sub.tier === 'free') {
    return errorResponse('invalid_state', 'Already on free plan', 400, requestId);
  }
  if (sub.downgrade_scheduled_at) {
    return errorResponse('conflict', 'Downgrade already scheduled', 409, requestId);
  }

  // Default downgrade date is next refill, or 30 days from now
  const downgradeAt =
    sub.next_refill_at ?? new Date(Date.now() + 30 * 86_400_000).toISOString();

  await execute(
    env.DB,
    `UPDATE subscriptions SET downgrade_scheduled_at = ?, updated_at = datetime('now') WHERE user_id = ?`,
    downgradeAt, user.id,
  );

  await writeAuditEvent({
    db: env.DB,
    actorUserId: user.id,
    entityType: 'billing',
    entityId: user.id,
    action: 'downgrade_scheduled',
    metadata: { targetPlan: body?.targetPlan ?? 'free', scheduleDate: downgradeAt },
    ip,
  });

  return new Response(
    JSON.stringify({ scheduled: true, downgradeAt, targetPlan: body?.targetPlan ?? 'free' }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
