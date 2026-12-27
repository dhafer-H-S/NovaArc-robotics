/**
 * POST /api/me/subscription/checkout — create a checkout session for plan upgrade
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, errorResponse, newId } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit, getClientIp } from '~/lib/middleware/rateLimit';

const VALID_PLANS = ['free', 'pro_10m', 'pro_20m', 'teams', 'enterprise'];
const VALID_CYCLES = ['monthly', 'yearly'];

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await rateLimit(env.SESSIONS, 'checkout', user.id, { max: 5, windowSecs: 300 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const body = await request
    .json<{ planId: string; billingCycle: string; promoCode?: string; origin?: string }>()
    .catch(() => null);

  if (!body?.planId || !body?.billingCycle) {
    return errorResponse('invalid_payload', 'planId and billingCycle required', 400, requestId);
  }
  if (!VALID_PLANS.includes(body.planId)) {
    return errorResponse('invalid_payload', `planId must be one of: ${VALID_PLANS.join(', ')}`, 400, requestId);
  }
  if (!VALID_CYCLES.includes(body.billingCycle)) {
    return errorResponse('invalid_payload', 'billingCycle must be monthly or yearly', 400, requestId);
  }

  const sessionId = newId('co');
  const ip = getClientIp(request);

  await execute(
    env.DB,
    `INSERT INTO payment_events
       (id, user_id, event_type, amount_cents, currency, plan_id, provider, status, description, created_at)
     VALUES (?, ?, 'checkout_initiated', 0, 'USD', ?, 'stripe', 'pending', ?, datetime('now'))`,
    sessionId, user.id, body.planId,
    `Checkout for ${body.planId} ${body.billingCycle}${body.promoCode ? ` (promo: ${body.promoCode})` : ''}`,
  );

  // In production: call Stripe API to create checkout session.
  // The sessionId is stored in payment_events for webhook reconciliation.
  const checkoutUrl = `https://billing.novaarc.dev/checkout/${sessionId}?plan=${body.planId}&cycle=${body.billingCycle}&uid=${user.id}`;

  return new Response(JSON.stringify({ checkoutUrl, sessionId }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
