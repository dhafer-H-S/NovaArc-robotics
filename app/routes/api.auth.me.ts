/**
 * GET /api/v1/auth/me
 *
 * Returns the currently authenticated user's identity and plan tier.
 * Used by app/root.tsx loader to hydrate the React session context.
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

  // Fetch subscription status
  const sub = await queryOne<{
    tier: string;
    status: string;
    monthly_token_quota: number;
    tokens_used: number;
    daily_limit: number;
    next_refill_at: string;
    token_budget: number | null;
    expires_at: string | null;
    plan_label: string | null;
  }>(env.DB, `SELECT tier, status, monthly_token_quota, tokens_used, daily_limit, next_refill_at, token_budget, expires_at, plan_label FROM subscriptions WHERE user_id = ?`, user.id);

  return new Response(
    JSON.stringify({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        avatarUrl: user.avatarUrl,
        role: user.role,
        accountType: user.accountType,
        planTier: user.planTier,
        impersonatedBy: user.impersonatedBy ?? null,
      },
      subscription: sub
        ? {
            tier: sub.tier,
            status: sub.status,
            monthlyTokenQuota: sub.monthly_token_quota,
            tokensUsed: sub.tokens_used,
            dailyLimit: sub.daily_limit,
            nextRefillAt: sub.next_refill_at,
            tokenBudget: sub.token_budget,
            expiresAt: sub.expires_at,
            planLabel: sub.plan_label,
          }
        : null,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
