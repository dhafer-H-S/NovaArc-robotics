/**
 * GET /api/me/subscription/billing-portal — return signed billing portal URL
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, errorResponse } from '~/lib/db/client';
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

  const sub = await queryOne<{ provider_customer_id: string | null; tier: string }>(
    env.DB,
    `SELECT provider_customer_id, tier FROM subscriptions WHERE user_id = ?`,
    user.id,
  );

  if (!sub?.provider_customer_id) {
    return errorResponse(
      'billing_not_configured',
      'No billing account linked. Complete a checkout first.',
      400,
      requestId,
    );
  }

  // In production: create a Stripe Customer Portal session via API call.
  // The URL should be short-lived (Stripe portal sessions expire in ~5 min).
  const portalUrl = `https://billing.novaarc.dev/portal/${sub.provider_customer_id}?return_url=${encodeURIComponent('https://app.novaarc.dev/settings/subscription')}`;

  return new Response(JSON.stringify({ portalUrl }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
