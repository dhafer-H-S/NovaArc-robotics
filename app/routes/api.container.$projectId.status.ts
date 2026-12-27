/**
 * GET /api/container/:projectId/status?port=3000
 *
 * Probes whether a TCP port is accepting connections inside the container.
 * Response: { ready: boolean, port: number }
 * Auth-gated: user must own the project.
 */
import { type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const url = new URL(request.url);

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

  const port = new URL(request.url).searchParams.get('port') ?? '3000';

  if (url.searchParams.get('health') === 'terminal') {
    const terminalUrl = new URL(request.url);
    terminalUrl.pathname = `/api/container/${projectId}/terminal`;
    terminalUrl.search = '?health=1';

    const probe = await fetch(terminalUrl.toString(), {
      method: 'GET',
      headers: request.headers,
    }).catch(() => null);

    if (!probe?.ok) {
      return Response.json({ ok: false, reason: 'terminal_route_unhealthy' }, { status: 503 });
    }

    return Response.json({ ok: true, route: 'terminal' });
  }

  if (url.searchParams.get('health') === 'collab') {
    const collabUrl = new URL(request.url);
    collabUrl.pathname = `/api/collab/${projectId}/ws`;
    collabUrl.search = '?health=1';

    const probe = await fetch(collabUrl.toString(), {
      method: 'GET',
      headers: request.headers,
    }).catch(() => null);

    if (!probe?.ok) {
      return Response.json({ ok: false, reason: 'collab_route_unhealthy' }, { status: 503 });
    }

    return Response.json({ ok: true, route: 'collab' });
  }

  if (url.searchParams.get('health') === 'build') {
    const latestJob = await queryOne<{
      id: string;
      status: string;
      error_message: string | null;
      created_at: string;
      updated_at: string;
    }>(
      env.DB,
      `SELECT id, status, error_message, created_at, updated_at
         FROM build_jobs
        WHERE project_id = ? AND user_id = ?
        ORDER BY datetime(created_at) DESC
        LIMIT 1`,
      projectId,
      user.id,
    ).catch(() => null);

    return Response.json({
      ok: true,
      build: latestJob
        ? {
            id: latestJob.id,
            status: latestJob.status,
            errorMessage: latestJob.error_message,
            createdAt: latestJob.created_at,
            updatedAt: latestJob.updated_at,
          }
        : null,
    });
  }

  return env.CONTAINERS.fetch(
    new Request(`https://container/container/${projectId}/status?port=${encodeURIComponent(port)}`, { method: 'GET' }),
  );
}
