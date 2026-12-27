/**
 * GET  /api/agents  — list the current user's agents
 * POST /api/agents  — create a new agent
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { createAgent, listAgents } from '~/lib/agents/service';
import type { AgentSkillSelection } from '~/lib/agents/types';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const agents = await listAgents(env, user.id);
  return Response.json({ agents });
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  let body: {
    name?: string;
    avatar?: string;
    description?: string;
    purpose?: string;
    instructions?: string;
    skills?: Array<AgentSkillSelection | string>;
    model?: string;
    permissions?: Record<string, boolean>;
  };

  try {
    body = await request.json();
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  if (!body.name || !body.name.trim()) {
    return new Response('Agent name is required', { status: 400 });
  }

  try {
    const agent = await createAgent({
      env,
      userId: user.id,
      name: body.name,
      avatar: body.avatar,
      description: body.description,
      purpose: body.purpose,
      instructions: body.instructions,
      skills: body.skills,
      model: body.model,
      permissions: body.permissions,
      ip: request.headers.get('cf-connecting-ip'),
    });

    return Response.json({ agent }, { status: 201 });
  } catch (err) {
    if (err instanceof Response) {
      return err;
    }

    return new Response('Failed to create agent', { status: 500 });
  }
}
