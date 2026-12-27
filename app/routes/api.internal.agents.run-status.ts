/**
 * /api/internal/agents/run-status — internal, HMAC-authenticated endpoint.
 *
 * Called by the agents worker when a browser run reaches a terminal (or notable)
 * state, so the run history shows the real status even after the WebSocket
 * closes. Body: { runId, status, error? }.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { json } from '@remix-run/cloudflare';
import { verifyAgentsSignature } from '~/lib/agents/hmac';
import { setAgentRunStatusById } from '~/lib/agents/service';

const VALID = new Set(['running', 'awaiting_user', 'paused', 'done', 'failed']);

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;

  if (request.method !== 'POST') {
    return json({ ok: false, error: 'POST only' }, { status: 405 });
  }

  const secret = env.AGENTS_HMAC_SECRET;
  if (!secret) {
    return json({ ok: false, error: 'run-status not configured' }, { status: 503 });
  }

  const rawBody = await request.text();
  const valid = await verifyAgentsSignature({
    secret,
    rawBody,
    timestamp: request.headers.get('x-agents-timestamp'),
    signature: request.headers.get('x-agents-signature'),
  });

  if (!valid) {
    return json({ ok: false, error: 'invalid signature' }, { status: 401 });
  }

  let body: { runId?: string; status?: string; error?: string };
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json({ ok: false, error: 'invalid json' }, { status: 400 });
  }

  if (!body.runId || !body.status || !VALID.has(body.status)) {
    return json({ ok: false, error: 'invalid payload' }, { status: 400 });
  }

  await setAgentRunStatusById(
    env,
    body.runId,
    body.status as 'running' | 'awaiting_user' | 'paused' | 'done' | 'failed',
    body.error ?? null,
  ).catch(() => undefined);

  return json({ ok: true });
}
