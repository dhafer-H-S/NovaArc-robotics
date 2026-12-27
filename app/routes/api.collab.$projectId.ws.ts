/**
 * GET /api/collab/:projectId/ws  (WebSocket upgrade)
 *
 * Auth-gates the connection, then proxies the WebSocket upgrade to the
 * CollabRoom Durable Object inside the nova-arc-containers worker.
 * The DO implements the y-websocket server protocol for Yjs collaborative editing.
 */
import { type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  // Lightweight probe used by the UI to check route availability without opening a WS.
  if (new URL(request.url).searchParams.get('health') === '1') {
    return Response.json({ ok: true, route: 'collab-ws', expectsUpgrade: true });
  }

  // Must be a WebSocket upgrade
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('Expected WebSocket upgrade', { status: 426 });
  }

  // Auth check
  let user: { id: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.projectId;
  if (!projectId || !/^[\w-]{1,128}$/.test(projectId)) {
    return new Response('Invalid projectId', { status: 400 });
  }

  // Verify the user has access (owner OR collaborator)
  const access = await queryOne<{ id: string }>(
    env.DB,
    `SELECT p.id FROM projects p
     LEFT JOIN project_memberships pm ON pm.project_id = p.id AND pm.user_id = ?
     WHERE p.id = ? AND p.status != 'deleted' AND (p.owner_user_id = ? OR pm.user_id = ?)`,
    user.id,
    projectId,
    user.id,
    user.id,
  );
  if (!access) return new Response('Forbidden', { status: 403 });

  // Proxy the WebSocket upgrade to the CollabRoom Durable Object
  const collabRequest = new Request(
    `https://collab/collab/${projectId}`,
    request,
  );
  const response = await env.COLLAB.fetch(collabRequest);

  // WebSocket proxy must return 101; a 200 here indicates handshake breakage.
  if (response.status !== 101) {
    return new Response('Collab websocket handshake failed', {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  return response;
}
