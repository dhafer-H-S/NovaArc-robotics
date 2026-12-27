/**
 * nova-arc-agents — live-browser worker entrypoint.
 *
 * Routes (reached via the Pages app's AGENTS service binding):
 *   GET  /health
 *   GET  /session/:runId/ws   (WebSocket upgrade)  → AgentBrowserRoom
 *
 * The Pages proxy authenticates the user, then forwards the WebSocket upgrade
 * here with an `x-agent-run` header carrying the run configuration (agent
 * instructions, skills, goal). One AgentBrowserRoom per runId.
 */
import type { AgentsEnv } from './types';
import { AgentBrowserRoom } from './agent-browser-room';
import { verifyBody } from './hmac';
import { putSession, type StoredCookie } from './session-store';

export { AgentBrowserRoom };

const RUN_ID_RE = /^[\w-]{1,128}$/;

export default {
  async fetch(request: Request, env: AgentsEnv): Promise<Response> {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);
    const [segment, runId, sub] = parts;

    if (segment === 'health' && request.method === 'GET') {
      return Response.json({ ok: true, service: 'nova-arc-agents', ts: Date.now() });
    }

    // Internal: store an imported/captured session (HMAC-signed by the Pages app).
    if (segment === 'internal' && runId === 'sessions' && sub === 'import' && request.method === 'POST') {
      return handleSessionImport(request, env);
    }

    if (segment === 'session' && runId && sub === 'ws') {
      if (!RUN_ID_RE.test(runId)) {
        return new Response('invalid runId', { status: 400 });
      }

      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 });
      }

      const id = env.AGENT_BROWSER.idFromName(runId);
      const room = env.AGENT_BROWSER.get(id);
      return room.fetch(new Request('https://room.internal/ws', request));
    }

    return new Response('not found', { status: 404 });
  },
};

interface ImportBody {
  userId: string;
  domain: string;
  label?: string;
  cookies: StoredCookie[];
}

/** Encrypt + store a session imported from the user's own browser. */
async function handleSessionImport(request: Request, env: AgentsEnv): Promise<Response> {
  const secret = env.AGENTS_HMAC_SECRET;
  if (!secret) return new Response('not configured', { status: 500 });

  const raw = await request.text();
  const ok = await verifyBody(
    secret,
    raw,
    request.headers.get('x-agents-timestamp'),
    request.headers.get('x-agents-signature'),
  );
  if (!ok) return new Response('bad signature', { status: 401 });

  let body: ImportBody;
  try {
    body = JSON.parse(raw) as ImportBody;
  } catch {
    return new Response('bad body', { status: 400 });
  }

  if (!body.userId || !body.domain || !Array.isArray(body.cookies) || !body.cookies.length) {
    return new Response('missing fields', { status: 400 });
  }

  try {
    await putSession(env, body.userId, body.domain, body.cookies, {
      label: body.label || body.domain,
      source: 'imported',
    });
    return Response.json({ ok: true, domain: body.domain, count: body.cookies.length });
  } catch {
    return new Response('store failed', { status: 500 });
  }
}
