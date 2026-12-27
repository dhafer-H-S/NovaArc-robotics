import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, type UIMessage } from 'ai';
import { useMemo, useRef, useState, useEffect } from 'react';
import { Markdown } from '~/components/chat/Markdown';
import { getMessageText, getMessageReasoning, toChatMessage } from '~/lib/runtime/message-adapter';

interface AgentChatProps {
  agentId: string;
  agentName: string;
  agentAvatar: string;
  initialMessages: Array<{ role: 'user' | 'assistant'; content: string }>;
}

/**
 * Standalone conversational chat with a user-created agent. Streams from
 * /api/agents/:id/chat (v5 UI-message stream). Deliberately simpler than the
 * builder chat — no artifacts, files, or build machinery.
 */
export function AgentChat({ agentId, agentName, agentAvatar, initialMessages }: AgentChatProps) {
  const seededMessages = useMemo<UIMessage[]>(
    () =>
      initialMessages.map((m, i) => ({
        id: `seed-${i}`,
        role: m.role,
        parts: [{ type: 'text', text: m.content }],
      })),
    [initialMessages],
  );

  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  const { messages, status, sendMessage } = useChat({
    transport: new DefaultChatTransport({
      api: `/api/agents/${agentId}/chat`,
      // The server expects the content-based wire contract; convert v5 UIMessages
      // (parts[]) back to {role, content} so streamText receives real text.
      prepareSendMessagesRequest: ({ messages, body }) => ({
        body: { ...body, messages: messages.map(toChatMessage) },
      }),
    }),
    messages: seededMessages,
  });

  const isLoading = status === 'submitted' || status === 'streaming';

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, isLoading]);

  const handleSend = () => {
    const text = input.trim();
    if (!text || isLoading) return;

    sendMessage({ text });
    setInput('');
  };

  const isEmoji = !agentAvatar.startsWith('i-');

  return (
    <div className="flex flex-col h-full max-w-3xl mx-auto w-full">
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-6 space-y-6">
        {messages.length === 0 && (
          <div className="text-center py-16">
            <div className="w-14 h-14 rounded-xl bg-novaArc-elements-background-depth-3 flex items-center justify-center text-2xl mx-auto mb-3 text-accent">
              {isEmoji ? agentAvatar : <div className={`${agentAvatar} w-7 h-7`} />}
            </div>
            <p className="text-sm text-novaArc-elements-textSecondary">
              Start a conversation with <span className="font-medium text-novaArc-elements-textPrimary">{agentName}</span>.
            </p>
          </div>
        )}

        {messages.map((message) => {
          const text = getMessageText(message);
          const reasoning = getMessageReasoning(message);
          const isUser = message.role === 'user';

          return (
            <div key={message.id} className={`flex gap-3 ${isUser ? 'flex-row-reverse' : ''}`}>
              <div className="flex-shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-sm bg-novaArc-elements-background-depth-3 text-accent">
                {isUser ? (
                  <div className="i-ph:user-bold w-4 h-4" />
                ) : isEmoji ? (
                  agentAvatar
                ) : (
                  <div className={`${agentAvatar} w-4 h-4`} />
                )}
              </div>
              <div
                className={`min-w-0 max-w-[80%] rounded-xl px-4 py-2.5 ${
                  isUser
                    ? 'bg-accent text-white'
                    : 'bg-novaArc-elements-background-depth-2 text-novaArc-elements-textPrimary'
                }`}
              >
                {reasoning && !isUser && (
                  <details className="mb-2 text-xs text-novaArc-elements-textSecondary">
                    <summary className="cursor-pointer">Thought process</summary>
                    <div className="mt-1 whitespace-pre-wrap">{reasoning}</div>
                  </details>
                )}
                {isUser ? (
                  <p className="whitespace-pre-wrap text-sm">{text}</p>
                ) : (
                  <div className="text-sm">
                    <Markdown>{text}</Markdown>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {isLoading && messages[messages.length - 1]?.role === 'user' && (
          <div className="flex gap-3">
            <div className="flex-shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-sm bg-novaArc-elements-background-depth-3 text-accent">
              {isEmoji ? agentAvatar : <div className={`${agentAvatar} w-4 h-4`} />}
            </div>
            <div className="rounded-xl px-4 py-3 bg-novaArc-elements-background-depth-2">
              <div className="i-svg-spinners:three-dots w-5 h-5 text-novaArc-elements-textSecondary" />
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-novaArc-elements-borderColor p-4">
        <div className="flex items-end gap-2 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-3 py-2 focus-within:border-accent">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            rows={1}
            placeholder={`Message ${agentName}…`}
            className="flex-1 resize-none bg-transparent text-sm text-novaArc-elements-textPrimary outline-none max-h-40 py-1"
          />
          <button
            onClick={handleSend}
            disabled={!input.trim() || isLoading}
            className="flex-shrink-0 w-8 h-8 rounded-lg bg-accent text-white flex items-center justify-center disabled:opacity-40 hover:bg-accent/90"
          >
            <div className="i-ph:arrow-up-bold w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
