/**
 * /api/agents/sessions
 *
 *   GET  → list the current user's saved website sessions (metadata only).
 *   POST { intent: 'connect-token' }
 *        → mint a short-lived pairing token for the NovaArc browser extension,
 *          so it can import sessions from the user's own browser.
 *
 * The pairing token maps to the user in KV and is sent by the extension as the
 * `x-nova-connect` header to /api/agents/sessions/import.
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { listUserSessions } from '~/lib/agents/service';

const CONNECT_TOKEN_TTL = 60 * 60 * 24 * 30; // 30 days
const CONNECT_KV_PREFIX = 'agentconnect:';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const sessions = await listUserSessions(env, user.id);
  return Response.json({ ok: true, sessions });
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  let body: { intent?: string };
  try {
    body = await request.json();
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  if (body.intent === 'connect-token') {
    const token = `nc_${nanoid(32)}`;
    await env.SESSIONS.put(`${CONNECT_KV_PREFIX}${token}`, user.id, { expirationTtl: CONNECT_TOKEN_TTL });
    return Response.json({ ok: true, token, expiresInDays: 30 });
  }

  return new Response('Unknown intent', { status: 400 });
}
