/**
 * GET  /api/me/tokens — monthly + daily token usage with recent event log
 * POST /api/me/tokens — start a token reload checkout (paid plans only)
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, queryMany, execute, errorResponse, newId } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit, getClientIp } from '~/lib/middleware/rateLimit';
import { getPlanLimits } from '~/lib/planLimits';
import { getMonthlyUsage } from '~/lib/usage';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const today = new Date().toISOString().slice(0, 10); // 'YYYY-MM-DD'

  const [sub, usage, dailyRow, recentEvents] = await Promise.all([
    queryOne<{
      tier: string;
      daily_limit: number;
      rollover_tokens: number;
      token_budget: number | null;
      next_refill_at: string | null;
    }>(
      env.DB,
      `SELECT tier, daily_limit, rollover_tokens, token_budget, next_refill_at
       FROM subscriptions WHERE user_id = ?`,
      user.id,
    ),
    getMonthlyUsage(env.DB, user.id),
    queryOne<{ tokens_used: number }>(
      env.DB,
      `SELECT tokens_used FROM daily_token_usage WHERE user_id = ? AND date = ?`,
      user.id, today,
    ),
    queryMany<{
      id: string;
      source: string;
      tokens_delta: number | null;
      model: string | null;
      created_at: string;
    }>(
      env.DB,
      `SELECT id, source, tokens_delta, model, created_at
       FROM token_events WHERE user_id = ?
       ORDER BY created_at DESC LIMIT 25`,
      user.id,
    ),
  ]);

  const limits = getPlanLimits(sub?.tier ?? user.planTier);
  const baseQuota = sub?.token_budget ?? limits.aiTokensPerMonth;
  const quota = baseQuota === null ? null : Math.max(0, baseQuota + (usage.bonus_ai_tokens ?? 0));
  const used = usage.ai_tokens_used ?? 0;
  const dailyUsed = dailyRow?.tokens_used ?? 0;
  const dailyLimit = sub?.daily_limit ?? 0;

  return new Response(
    JSON.stringify({
      monthly: {
        quota,
        used,
        remaining: quota === null ? null : Math.max(0, quota - used),
        bonusTokens: usage.bonus_ai_tokens ?? 0,
        rolloverTokens: sub?.rollover_tokens ?? 0,
        nextRefillAt: sub?.next_refill_at ?? null,
      },
      daily: {
        limit: dailyLimit,
        used: dailyUsed,
        remaining: dailyLimit > 0 ? Math.max(0, dailyLimit - dailyUsed) : null,
      },
      recentEvents: recentEvents.map((e) => ({
        id: e.id,
        source: e.source,
        tokensDelta: e.tokens_delta,
        model: e.model,
        createdAt: e.created_at,
      })),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST to request token reload', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await rateLimit(env.SESSIONS, 'token_reload', user.id, { max: 3, windowSecs: 3600 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const sub = await queryOne<{ tier: string }>(
    env.DB,
    `SELECT tier FROM subscriptions WHERE user_id = ?`,
    user.id,
  );

  if (!sub || sub.tier === 'free' || sub.tier === 'demo') {
    return errorResponse('not_eligible', 'Token reload requires a paid plan', 403, requestId);
  }

  const reloadId = newId('rl');
  // In production: create a Stripe checkout session for the token pack.
  const checkoutUrl = `https://billing.novaarc.dev/reload/${reloadId}?uid=${user.id}`;

  return new Response(JSON.stringify({ checkoutUrl, reloadId }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
