/**
 * _app.agents.$agentId.run.tsx — Live-browser run workspace (/agents/:id/run)
 *
 * Side-by-side: the agent's activity rail + the live browser it drives. Only
 * available for browser-capable agents.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { ClientOnly } from 'remix-utils/client-only';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { getAgent } from '~/lib/agents/service';
import { signInSitesForSkills, type AgentSkillId } from '~/lib/agents/skills-catalog';
import { AgentRunWorkspace } from '~/components/agents/AgentRunWorkspace.client';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  let user;
  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }

  const agentId = params.agentId;
  if (!agentId) throw redirect('/agents');

  const agent = await getAgent(env, agentId, user.id);
  if (!agent) throw redirect('/agents');

  // Non-browser agents have no run workspace — send them to chat.
  if (!agent.requiresBrowser) {
    throw redirect(`/agents/${agentId}/chat`);
  }

  const skillIds = agent.skills.map((s) => s.id) as AgentSkillId[];

  return json({
    agent: { id: agent.id, name: agent.name, avatar: agent.avatar },
    signInSites: signInSitesForSkills(skillIds),
  });
}

export default function AgentRunPage() {
  const { agent, signInSites } = useLoaderData<typeof loader>();

  return (
    <div className="flex flex-col h-full bg-novaArc-elements-background-depth-1">
      <header className="flex items-center gap-3 px-4 py-3 border-b border-novaArc-elements-borderColor flex-shrink-0">
        <Link
          to={`/agents/${agent.id}`}
          className="inline-flex items-center gap-1.5 text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
        >
          <div className="i-ph:arrow-left-bold w-4 h-4" />
        </Link>
        <span className="font-medium text-novaArc-elements-textPrimary">{agent.name}</span>
        <span className="text-xs text-novaArc-elements-textTertiary">· Live browser</span>
      </header>

      <div className="flex-1 min-h-0">
        <ClientOnly fallback={<div className="p-6 text-sm text-novaArc-elements-textSecondary">Loading…</div>}>
          {() => (
            <AgentRunWorkspace
              agentId={agent.id}
              agentName={agent.name}
              agentAvatar={agent.avatar}
              signInSites={signInSites}
            />
          )}
        </ClientOnly>
      </div>
    </div>
  );
}
