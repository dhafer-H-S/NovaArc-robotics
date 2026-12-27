/**
 * GET /api/v1/billing/subscription  — current subscription
 * GET /api/v1/billing/tokens        — token usage breakdown
 * GET /api/v1/billing/plans         — available plans
 *
 * Remix route: api.billing.ts handles the collection; sub-resources as sub-files.
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, queryMany } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

interface SubscriptionRow {
  tier: string;
  billing_cycle: string;
  status: string;
  monthly_token_quota: number;
  tokens_used: number;
  daily_limit: number;
  next_refill_at: string;
  token_budget: number | null;
  expires_at: string | null;
  plan_label: string | null;
}

interface TokenEventRow {
  id: string;
  source: string;
  tokens_delta: number;
  model: string | null;
  description: string | null;
  created_at: string;
}

const PLANS = [
  { id: 'free', label: 'Free', monthlyTokenQuota: 1_000_000, dailyLimit: 300_000, price: 0 },
  { id: 'pro', label: 'Pro', monthlyTokenQuota: 10_000_000, dailyLimit: 2_000_000, price: 20 },
  { id: 'teams', label: 'Teams', monthlyTokenQuota: 50_000_000, dailyLimit: 10_000_000, price: 50 },
  { id: 'enterprise', label: 'Enterprise', monthlyTokenQuota: null, dailyLimit: null, price: null },
];

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const url = new URL(request.url);
  const view = url.searchParams.get('view') ?? 'subscription';

  if (view === 'plans') {
    return new Response(JSON.stringify({ plans: PLANS }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  const sub = await queryOne<SubscriptionRow>(
    env.DB,
    `SELECT tier, billing_cycle, status, monthly_token_quota, tokens_used, daily_limit,
            next_refill_at, token_budget, expires_at, plan_label
     FROM subscriptions WHERE user_id = ?`,
    user.id,
  );

  if (view === 'tokens') {
    const events = await queryMany<TokenEventRow>(
      env.DB,
      `SELECT id, source, tokens_delta, model, description, created_at
       FROM token_events WHERE user_id = ?
       ORDER BY created_at DESC LIMIT 50`,
      user.id,
    );

    return new Response(
      JSON.stringify({
        used: sub?.tokens_used ?? 0,
        quota: sub?.monthly_token_quota ?? 0,
        dailyLimit: sub?.daily_limit ?? 0,
        tokenBudget: sub?.token_budget ?? null,
        events: events.map((e) => ({
          id: e.id, source: e.source, tokensDelta: e.tokens_delta,
          model: e.model, description: e.description, createdAt: e.created_at,
        })),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // Default: subscription
  return new Response(
    JSON.stringify({
      subscription: sub
        ? {
            tier: sub.tier, billingCycle: sub.billing_cycle, status: sub.status,
            monthlyTokenQuota: sub.monthly_token_quota, tokensUsed: sub.tokens_used,
            dailyLimit: sub.daily_limit, nextRefillAt: sub.next_refill_at,
            tokenBudget: sub.token_budget, expiresAt: sub.expires_at, planLabel: sub.plan_label,
          }
        : null,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
