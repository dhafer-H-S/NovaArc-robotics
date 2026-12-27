/**
 * POST /api/agents/:agentId/chat — stream a conversation with a user-created agent.
 *
 * Conversational only (no artifacts / no build machinery). The system prompt is
 * composed from the agent's instructions + its selected skills. Messages persist
 * to R2 under the agent's rolling conversation. Browser skills are acknowledged
 * here but their live execution belongs to the run workspace (Phase 5).
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { createUIMessageStream, createUIMessageStreamResponse, stepCountIs } from 'ai';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';
import { getLLMConfig } from '~/lib/.server/llm/api-key';
import { streamText, type Messages, type StreamingOptions } from '~/lib/.server/llm/stream-text';
import { buildAgentSystemPrompt } from '~/lib/.server/llm/skills/agent-skills';
import { buildAgentTools } from '~/lib/agents/tools';
import { toolGroupsForSkills, type AgentToolGroup } from '~/lib/agents/skills-catalog';
import { getPlanLimits } from '~/lib/planLimits';
import { getMonthlyUsage, incrementMonthlyUsage } from '~/lib/usage';
import {
  getAgent,
  getOrCreateConversation,
  saveConversationMessages,
  type AgentChatMessage,
} from '~/lib/agents/service';

function toChatMessages(messages: Messages): AgentChatMessage[] {
  return messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({
      role: m.role as 'user' | 'assistant',
      content:
        typeof m.content === 'string'
          ? m.content
          : (m.content as Array<{ type: string; text?: string }>)
              .filter((p) => p.type === 'text')
              .map((p) => p.text ?? '')
              .join('\n'),
    }));
}

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const agentId = params.agentId ?? '';

  const modelId = getLLMConfig(env).model;

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  try {
    await rateLimit(env.SESSIONS, 'agent-chat', user.id, { max: 60, windowSecs: 60 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const agent = await getAgent(env, agentId, user.id);
  if (!agent) {
    return new Response('Agent not found', { status: 404 });
  }

  // Token quota — same enforcement as the main chat route.
  const planLimits = getPlanLimits(user.planTier);
  const monthUsage = await getMonthlyUsage(env.DB, user.id);
  const quota = planLimits.aiTokensPerMonth;
  if (quota !== null && monthUsage.ai_tokens_used >= quota + monthUsage.bonus_ai_tokens) {
    return new Response(
      JSON.stringify({ error: { code: 'token_quota_exceeded', message: 'Token quota exhausted', requestId } }),
      { status: 429, headers: { 'Content-Type': 'application/json' } },
    );
  }

  let parsedBody: { messages: Messages };
  try {
    parsedBody = await request.json<{ messages: Messages }>();
  } catch {
    return new Response('Invalid request payload. Please resend your prompt.', { status: 400 });
  }

  const { messages } = parsedBody;
  if (!Array.isArray(messages) || messages.length === 0) {
    return new Response('No messages provided', { status: 400 });
  }

  const systemPrompt = buildAgentSystemPrompt(agent);
  const conversationId = await getOrCreateConversation(env, agentId, user.id).catch(() => null);

  // Grant the agent its non-browser tools (web research). Browser tools belong to
  // the live-browser run workspace, so exclude that group here.
  const skillIds = agent.skills.map((s) => s.id);
  const nonBrowserGroups = toolGroupsForSkills(skillIds).filter((g): g is AgentToolGroup => g !== 'browser');
  const tools = buildAgentTools(nonBrowserGroups);

  const options: StreamingOptions = {
    system: systemPrompt,
    ...(tools
      ? { tools, toolChoice: 'auto', stopWhen: stepCountIs(6) }
      : { toolChoice: 'none' }),
  };

  let assistantAccum = '';

  const uiStream = createUIMessageStream({
    execute: async ({ writer }) => {
      const result = streamText(messages, env, options, modelId);
      writer.merge(result.toUIMessageStream({ sendReasoning: true }));

      const [content, usage] = await Promise.all([result.text, result.usage]);
      assistantAccum = content;

      if (usage?.outputTokens) {
        const tokensUsed = (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
        await incrementMonthlyUsage(env.DB, user.id, { aiTokensUsed: tokensUsed }).catch(() => undefined);
      }

      // Persist the full thread (history + this reply) to R2.
      if (conversationId) {
        const thread = toChatMessages(messages);
        thread.push({ role: 'assistant', content: assistantAccum });
        await saveConversationMessages(env, agentId, user.id, conversationId, thread).catch(() => undefined);
      }
    },
  });

  return createUIMessageStreamResponse({ stream: uiStream });
}
