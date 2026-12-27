import type { UIMessage } from 'ai';
import type { ChatMessage } from '~/types/chat';

/** Concatenate all text parts of a v5 UIMessage into a plain string. */
export function getMessageText(message: UIMessage): string {
  return message.parts.map((part) => (part.type === 'text' ? part.text : '')).join('');
}

/** Concatenate all reasoning parts of a v5 UIMessage (the model's visible thinking). */
export function getMessageReasoning(message: UIMessage): string {
  return message.parts.map((part) => (part.type === 'reasoning' ? part.text : '')).join('');
}

/** Adapt a v5 UIMessage to the app's canonical content-based ChatMessage. */
export function toChatMessage(message: UIMessage): ChatMessage {
  const role = message.role === 'system' ? 'system' : message.role === 'assistant' ? 'assistant' : 'user';
  const reasoning = getMessageReasoning(message);

  return {
    id: message.id,
    role,
    content: getMessageText(message),
    ...(reasoning ? { reasoning } : {}),
  };
}

/** Adapt a stored content-based ChatMessage to a v5 UIMessage for `useChat` seeding. */
export function toUIMessage(message: ChatMessage): UIMessage {
  return {
    id: message.id,
    role: message.role === 'system' ? 'system' : message.role === 'assistant' ? 'assistant' : 'user',
    parts: [{ type: 'text', text: message.content }],
  };
}
