import { streamText as _streamText, type ModelMessage } from 'ai';
import { getLLMConfig } from '~/lib/.server/llm/api-key';
import { getModel } from '~/lib/.server/llm/model';
import { MAX_TOKENS } from './constants';
import { getSystemPrompt } from './prompts';

interface ToolResult<Name extends string, Args, Result> {
  state: 'result';
  toolCallId: string;
  toolName: Name;
  args: Args;
  result: Result;
}

interface Message {
  role: 'user' | 'assistant';
  content: string | Array<{ type: string; text?: string; image?: unknown }>;
  toolInvocations?: ToolResult<string, unknown, unknown>[];
  experimental_attachments?: Array<{ url: string; contentType: string; name?: string }>;
}

export type Messages = Message[];

export type StreamingOptions = Omit<Parameters<typeof _streamText>[0], 'model'>;

/**
 * @param messages        Conversation history
 * @param env             Cloudflare env (for API keys)
 * @param options         Standard AI SDK streaming options (spread last, so
 *                        callers can override `system`)
 * @param modelId         Optional model override (validated by the caller).
 *                        When provided, replaces the default configured model.
 */
export function streamText(messages: Messages, env: Env, options?: StreamingOptions, modelId?: string) {
  const llm = getLLMConfig(env);

  // if the caller supplies a modelId, patch the config rather than rebuilding it
  const effectiveConfig = modelId ? { ...llm, model: modelId } : llm;

  return _streamText({
    model: getModel(effectiveConfig),
    system: getSystemPrompt(),
    maxOutputTokens: MAX_TOKENS,
    messages: toModelMessages(messages),
    ...options,
  } as Parameters<typeof _streamText>[0]);
}

/** Flatten a content-based message body to plain text. */
function contentToText(content: Message['content']): string {
  if (typeof content === 'string') {
    return content;
  }

  return content
    .map((part) => (part.type === 'text' && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n');
}

/**
 * Convert our content-based `Messages` (the wire/persistence shape) into v5
 * `ModelMessage[]`. Image attachments become image content parts on the user
 * turn so vision models still receive them.
 */
function toModelMessages(messages: Messages): ModelMessage[] {
  return messages.map((message): ModelMessage => {
    const text = contentToText(message.content);
    const attachments = message.experimental_attachments ?? [];

    if (message.role === 'user' && attachments.length > 0) {
      const parts: Array<{ type: 'text'; text: string } | { type: 'image'; image: URL }> = [];

      if (text) {
        parts.push({ type: 'text', text });
      }

      for (const att of attachments) {
        if (att.contentType?.startsWith('image/')) {
          parts.push({ type: 'image', image: new URL(att.url) });
        }
      }

      return { role: 'user', content: parts };
    }

    return { role: message.role, content: text };
  });
}
