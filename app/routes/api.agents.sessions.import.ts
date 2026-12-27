/**
 * POST /api/agents/sessions/import — receive a website session imported from the
 * user's OWN browser by the NovaArc extension, and hand it to the agents worker
 * to encrypt + store. This is the path that makes Google/Apple-backed logins
 * work: their interactive OAuth can't run in the remote browser, but an
 * already-authenticated session imported from the user's browser can.
 *
 * Auth: `x-nova-connect` pairing token (minted at /api/agents/sessions),
 * resolved to a user via KV. CORS is open (no cookies used) so the browser
 * extension can call it.
 *
 * Body: { domain, label?, cookies: [{ name, value, domain, path, expires,
 *         httpOnly, secure, sameSite }] }
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { signAgentsBody } from '~/lib/agents/hmac';

const CONNECT_KV_PREFIX = 'agentconnect:';

function corsHeaders(request: Request): HeadersInit {
  const origin = request.headers.get('Origin') ?? '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, x-nova-connect',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

interface ImportCookie {
  name: string;
  value: string;
  domain: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: corsHeaders(request) });
  }

  const cors = corsHeaders(request);

  const token = request.headers.get('x-nova-connect');
  if (!token) {
    return Response.json({ ok: false, error: 'missing pairing token' }, { status: 401, headers: cors });
  }

  const userId = await env.SESSIONS.get(`${CONNECT_KV_PREFIX}${token}`);
  if (!userId) {
    return Response.json({ ok: false, error: 'invalid or expired token' }, { status: 401, headers: cors });
  }

  let body: { domain?: string; label?: string; cookies?: ImportCookie[] };
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: 'invalid json' }, { status: 400, headers: cors });
  }

  const domain = (body.domain || '').trim().toLowerCase().replace(/^\./, '');
  const cookies = Array.isArray(body.cookies) ? body.cookies : [];
  if (!domain || !cookies.length) {
    return Response.json({ ok: false, error: 'domain and cookies required' }, { status: 400, headers: cors });
  }

  const secret = env.AGENTS_HMAC_SECRET;
  if (!secret) {
    return Response.json({ ok: false, error: 'sessions not configured' }, { status: 503, headers: cors });
  }

  const forwardBody = JSON.stringify({ userId, domain, label: body.label || domain, cookies });
  const headers = await signAgentsBody(secret, forwardBody);

  const res = await env.AGENTS.fetch(
    new Request('https://nova-arc-agents/internal/sessions/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: forwardBody,
    }),
  );

  if (!res.ok) {
    return Response.json({ ok: false, error: 'store failed' }, { status: 502, headers: cors });
  }

  return Response.json({ ok: true, domain, count: cookies.length }, { headers: cors });
}
