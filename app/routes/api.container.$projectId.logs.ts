/**
 * GET /api/container/:projectId/logs
 *
 * Returns the tail of background process log files from the container.
 * Useful for diagnosing detached npm install / dev server issues.
 * Auth-gated: user must own the project.
 */
import { type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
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
    new Request(`https://container/container/${projectId}/logs`, { method: 'GET' }),
  );
}
