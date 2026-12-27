/**
 * POST /api/container/:projectId/exec
 *
 * Executes a shell command inside the container.
 * Request body: { command: string, cwd?: string }
 * Response: chunked text stream (stdout + stderr interleaved), ending with [exit N].
 * Auth-gated: user must own the project.
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;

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

  return env.CONTAINERS.fetch(
    new Request(`https://container/container/${projectId}/exec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: request.body,
      // @ts-expect-error - duplex required for streaming bodies
      duplex: 'half',
    }),
  );
}
