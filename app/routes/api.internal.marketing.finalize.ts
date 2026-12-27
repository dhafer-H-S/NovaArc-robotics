/**
 * /api/internal/marketing/finalize — internal, HMAC-authenticated endpoint.
 *
 * Called by the marketing worker's cron tick so autonomous runs reach their
 * terminal state (completed / partial / timed_out) and get a delivery report
 * even when the user has logged out and never reopens the Autopilot page.
 * Run logic lives here (Pages) so the worker stays a thin trigger.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { json } from '@remix-run/cloudflare';
import { verifyMarketingSignature } from '~/lib/marketing/hmac';
import { finalizeAllOpenRuns } from '~/lib/marketing/runs';

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;

  if (request.method !== 'POST') {
    return json({ ok: false, error: 'POST only' }, { status: 405 });
  }

  const secret = env.MARKETING_HMAC_SECRET;

  if (!secret) {
    return json({ ok: false, error: 'finalize not configured' }, { status: 503 });
  }

  const rawBody = await request.text();
  const valid = await verifyMarketingSignature({
    secret,
    rawBody,
    timestamp: request.headers.get('x-marketing-timestamp'),
    signature: request.headers.get('x-marketing-signature'),
  });

  if (!valid) {
    return json({ ok: false, error: 'invalid signature' }, { status: 401 });
  }

  const finalized = await finalizeAllOpenRuns(env);

  return json({ ok: true, finalized });
}
