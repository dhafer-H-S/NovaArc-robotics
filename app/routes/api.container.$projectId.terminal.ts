/**
 * GET /api/container/:projectId/terminal  (WebSocket upgrade)
 *
 * Proxies a WebSocket shell connection to the container agent's /terminal endpoint.
 * Auth-gated: user must own the project.
 *
 * NOTE: Cloudflare Pages supports WebSocket proxying via service bindings.
 * The client should use:
 *   new WebSocket(`wss://<host>/api/container/${projectId}/terminal`)
 */
import { type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const url = new URL(request.url);

  if (url.searchParams.get('health') === '1') {
    return Response.json({ ok: true, route: 'container-terminal', expectsUpgrade: true });
  }

  // WebSocket upgrade check
  const upgradeHeader = request.headers.get('Upgrade');
  if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
    return new Response('Expected WebSocket upgrade', { status: 426 });
  }

  let user: { id: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.projectId;
  if (!projectId || !/^[\w-]{1,128}$/.test(projectId)) {
    return new Response('invalid projectId', { status: 400 });
  }

  const project = await queryOne<{ id: string }>(
    env.DB,
    'SELECT id FROM projects WHERE id = ? AND owner_user_id = ?',
    projectId,
    user.id,
  );
  if (!project) return new Response('not found', { status: 404 });

  // Forward the WebSocket upgrade to the container's /terminal endpoint
  const containerRequest = new Request(
    `https://container/container/${projectId}/terminal`,
    request,
  );
  const response = await env.CONTAINERS.fetch(containerRequest);

  // WebSocket proxy must return 101; a 200 here indicates handshake breakage.
  if (response.status !== 101) {
    return new Response('Terminal websocket handshake failed', {
      status: 502,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }

  return response;
}
