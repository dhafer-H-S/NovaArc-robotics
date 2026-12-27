/**
 * GET /api/projects/:id/agents — agents assigned to this project (owner-scoped).
 *
 * Powers the builder chat's agent selector. Browser-requiring agents are
 * excluded — they run in the dedicated live-browser workspace, not as a plain
 * chat brain.
 */
import { type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { listAgentsForProject } from '~/lib/agents/service';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return new Response('missing id', { status: 400 });

  const agents = await listAgentsForProject(env, projectId, user.id).catch(() => []);

  return Response.json({
    agents: agents
      .filter((a) => !a.requiresBrowser)
      .map((a) => ({ id: a.id, name: a.name, avatar: a.avatar, description: a.description })),
  });
}
