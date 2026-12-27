/**
 * GET /api/me/subscription — subscription details and status
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const sub = await queryOne<{
    tier: string;
    billing_cycle: string;
    status: string;
    monthly_token_quota: number;
    tokens_used: number;
    daily_limit: number;
    rollover_tokens: number;
    next_refill_at: string | null;
    downgrade_scheduled_at: string | null;
    provider_customer_id: string | null;
    created_at: string;
  }>(
    env.DB,
    `SELECT tier, billing_cycle, status, monthly_token_quota, tokens_used, daily_limit,
            rollover_tokens, next_refill_at, downgrade_scheduled_at, provider_customer_id, created_at
     FROM subscriptions WHERE user_id = ?`,
    user.id,
  );

  if (!sub) {
    return new Response(JSON.stringify({ subscription: null }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  return new Response(
    JSON.stringify({
      subscription: {
        tier: sub.tier,
        billingCycle: sub.billing_cycle,
        status: sub.status,
        monthlyTokenQuota: sub.monthly_token_quota,
        tokensUsed: sub.tokens_used,
        rolloverTokens: sub.rollover_tokens,
        dailyLimit: sub.daily_limit,
        nextRefillAt: sub.next_refill_at,
        downgradeScheduledAt: sub.downgrade_scheduled_at,
        hasPaymentMethod: Boolean(sub.provider_customer_id),
        memberSince: sub.created_at,
      },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
