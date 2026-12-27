/**
 * GET    /api/agents/:agentId  — fetch one agent (+ assigned project ids)
 * PATCH  /api/agents/:agentId  — update fields
 * DELETE /api/agents/:agentId  — soft-delete
 * POST   /api/agents/:agentId  — assignment actions: { intent: 'assign'|'unassign', projectId }
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import {
  getAgent,
  updateAgent,
  deleteAgent,
  assignAgentToProject,
  unassignAgentFromProject,
  listAgentProjectIds,
  type UpdateAgentPatch,
} from '~/lib/agents/service';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const agentId = params.agentId;
  if (!agentId) return new Response('missing agentId', { status: 400 });

  const agent = await getAgent(env, agentId, user.id);
  if (!agent) return new Response('not found', { status: 404 });

  const assignedProjectIds = await listAgentProjectIds(env, agentId, user.id).catch(() => []);

  return Response.json({ agent, assignedProjectIds });
}

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const agentId = params.agentId;
  if (!agentId) return new Response('missing agentId', { status: 400 });

  try {
    if (request.method === 'DELETE') {
      await deleteAgent(env, agentId, user.id);
      return Response.json({ ok: true });
    }

    if (request.method === 'PATCH') {
      const patch = (await request.json()) as UpdateAgentPatch;
      const agent = await updateAgent(env, agentId, user.id, patch);
      return Response.json({ agent });
    }

    if (request.method === 'POST') {
      const body = (await request.json()) as { intent?: string; projectId?: string };

      if (!body.projectId) {
        return new Response('projectId is required', { status: 400 });
      }

      if (body.intent === 'assign') {
        await assignAgentToProject(env, agentId, body.projectId, user.id);
        return Response.json({ ok: true, assigned: true });
      }

      if (body.intent === 'unassign') {
        await unassignAgentFromProject(env, agentId, body.projectId, user.id);
        return Response.json({ ok: true, assigned: false });
      }

      return new Response('Unknown intent', { status: 400 });
    }

    return new Response('Method not allowed', { status: 405 });
  } catch (err) {
    if (err instanceof Response) {
      return err;
    }

    return new Response('Request failed', { status: 500 });
  }
}
