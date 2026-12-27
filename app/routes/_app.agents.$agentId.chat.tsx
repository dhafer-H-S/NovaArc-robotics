/**
 * _app.agents.$agentId.chat.tsx — Standalone chat with an agent (/agents/:id/chat)
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { ClientOnly } from 'remix-utils/client-only';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { getAgent, getOrCreateConversation, loadConversationMessages } from '~/lib/agents/service';
import { AgentChat } from '~/components/agents/AgentChat.client';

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

  const conversationId = await getOrCreateConversation(env, agentId, user.id).catch(() => null);
  const history = conversationId
    ? await loadConversationMessages(env, agentId, conversationId).catch(() => [])
    : [];

  return json({
    agent: { id: agent.id, name: agent.name, avatar: agent.avatar },
    history,
  });
}

export default function AgentChatPage() {
  const { agent, history } = useLoaderData<typeof loader>();

  return (
    <div className="flex flex-col h-full bg-novaArc-elements-background-depth-1">
      <header className="flex items-center gap-3 px-4 py-3 border-b border-novaArc-elements-borderColor flex-shrink-0">
        <Link
          to={`/agents/${agent.id}`}
          className="inline-flex items-center gap-1.5 text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
        >
          <div className="i-ph:arrow-left-bold w-4 h-4" />
        </Link>
        <div className="w-8 h-8 rounded-lg bg-novaArc-elements-background-depth-3 flex items-center justify-center text-accent">
          {agent.avatar.startsWith('i-') ? <div className={`${agent.avatar} w-4 h-4`} /> : <span>{agent.avatar}</span>}
        </div>
        <span className="font-medium text-novaArc-elements-textPrimary">{agent.name}</span>
      </header>

      <div className="flex-1 min-h-0">
        <ClientOnly fallback={<div className="p-6 text-sm text-novaArc-elements-textSecondary">Loading…</div>}>
          {() => (
            <AgentChat
              agentId={agent.id}
              agentName={agent.name}
              agentAvatar={agent.avatar}
              initialMessages={history}
            />
          )}
        </ClientOnly>
      </div>
    </div>
  );
}
