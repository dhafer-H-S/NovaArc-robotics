/**
 * PUT /api/container/:projectId/file?path=<relpath>
 *
 * Writes a file into the container's project directory.
 * The body is the raw file content (text or binary).
 * Auth-gated: user must own the project.
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;

  // Auth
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

  // Ownership check
  const project = await queryOne<{ id: string }>(
    env.DB,
    'SELECT id FROM projects WHERE id = ? AND owner_user_id = ?',
    projectId,
    user.id,
  );
  if (!project) return new Response('not found', { status: 404 });

  const filePath = new URL(request.url).searchParams.get('path');
  if (!filePath) return new Response('missing path', { status: 400 });

  // Proxy to container agent
  return env.CONTAINERS.fetch(
    new Request(`https://container/container/${projectId}/file?path=${encodeURIComponent(filePath)}`, {
      method: 'PUT',
      headers: { 'Content-Type': request.headers.get('Content-Type') ?? 'application/octet-stream' },
      body: request.body,
      // @ts-expect-error - duplex required for streaming bodies in some runtimes
      duplex: 'half',
    }),
  );
}
