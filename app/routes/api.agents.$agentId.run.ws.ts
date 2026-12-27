/**
 * GET /api/agents/:agentId/run/ws  (WebSocket upgrade)
 *
 * Authenticates the user, creates a run row, then forwards the WebSocket to the
 * agents worker's AgentBrowserRoom with the run configuration. The room drives a
 * live Browser Rendering session; the client streams screenshots and relays user
 * input (for human sign-in). Query params: goal (required), startUrl (optional).
 */
import { type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { getAgent, createAgentRun } from '~/lib/agents/service';
import { signInSitesForSkills, type AgentSkillId } from '~/lib/agents/skills-catalog';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const url = new URL(request.url);

  if (url.searchParams.get('health') === '1') {
    return Response.json({ ok: true, route: 'agent-run-ws', expectsUpgrade: true });
  }

  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('Expected WebSocket upgrade', { status: 426 });
  }

  let user: { id: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const agentId = params.agentId;
  if (!agentId) return new Response('missing agentId', { status: 400 });

  const agent = await getAgent(env, agentId, user.id);
  if (!agent) return new Response('not found', { status: 404 });

  if (!agent.requiresBrowser) {
    return new Response('This agent does not use the browser.', { status: 400 });
  }

  const goal = (url.searchParams.get('goal') || '').trim();
  if (!goal) return new Response('missing goal', { status: 400 });

  const startUrl = url.searchParams.get('startUrl') || undefined;

  const runId = await createAgentRun(env, agentId, user.id, goal).catch(() => null);
  if (!runId) return new Response('could not start run', { status: 500 });

  const skillIds = agent.skills.map((s) => s.id) as AgentSkillId[];
  const payload = {
    runId,
    agentId,
    userId: user.id,
    agentName: agent.name,
    instructions: agent.instructions,
    skills: skillIds,
    signInSites: signInSitesForSkills(skillIds),
    goal,
    startUrl,
  };

  // Forward the upgrade to the agents worker, carrying the run config.
  const proxyReq = new Request(`https://agents.internal/session/${runId}/ws`, request);
  try {
    proxyReq.headers.set('x-agent-run', JSON.stringify(payload));
  } catch {
    // header guard — fall through; the worker will error without config
  }

  const response = await env.AGENTS.fetch(proxyReq);

  if (response.status !== 101) {
    return new Response('Agent browser websocket handshake failed', {
      status: 502,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }

  return response;
}
