/**
 * /api/project/:projectId/mtime
 *
 * GET  — return the latest file-write timestamp for the project (used by the
 *         preview polling script to detect when files have changed).
 * PUT  — record a new timestamp (called by workbench / action-runner on every
 *         file write so the standalone preview URL auto-refreshes).
 *
 * No auth required for GET — the polling script runs inside the preview iframe
 * and has no session cookie.  PUT is called server-side from within the app so
 * no additional protection is needed beyond rate-limiting by obscurity.
 */
import type { LoaderFunctionArgs, ActionFunctionArgs } from '@remix-run/cloudflare';

const kvKey = (id: string) => `preview_mtime:${id}`;

export async function loader({ params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const { projectId } = params;

  if (!projectId || !/^[\w-]{1,128}$/.test(projectId)) {
    return new Response('bad request', { status: 400 });
  }

  const v = (await env.SESSIONS.get(kvKey(projectId))) ?? '0';

  return new Response(v, {
    headers: {
      'Content-Type': 'text/plain',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const { projectId } = params;

  if (!projectId || !/^[\w-]{1,128}$/.test(projectId)) {
    return new Response('bad request', { status: 400 });
  }

  if (request.method !== 'PUT') {
    return new Response('method not allowed', { status: 405 });
  }

  const now = String(Date.now());

  // Keep for 24 hours — long enough for any active session.
  await env.SESSIONS.put(kvKey(projectId), now, { expirationTtl: 86400 });

  return new Response(now, {
    headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' },
  });
}
