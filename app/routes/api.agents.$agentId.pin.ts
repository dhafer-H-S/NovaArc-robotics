/**
 * POST /api/agents/:agentId/pin  — pin/unpin an agent to the sidebar nav.
 *
 * Body: { intent: 'pin' | 'unpin' }
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { pinAgent, unpinAgent } from '~/lib/agents/service';

export async function action({ request, params, context }: ActionFunctionArgs) {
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

  const agentId = params.agentId;
  if (!agentId) return new Response('missing agentId', { status: 400 });

  let body: { intent?: string };
  try {
    body = await request.json();
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  try {
    if (body.intent === 'pin') {
      await pinAgent(env, agentId, user.id);
      return Response.json({ ok: true, pinned: true });
    }

    if (body.intent === 'unpin') {
      await unpinAgent(env, agentId, user.id);
      return Response.json({ ok: true, pinned: false });
    }

    return new Response('Unknown intent', { status: 400 });
  } catch (err) {
    if (err instanceof Response) return err;
    return new Response('Request failed', { status: 500 });
  }
}
