/**
 * Canonical chat message shape for NovaArc.
 *
 * The AI SDK v5 `useChat` hook works with `UIMessage` (a parts-based model). We
 * keep our own CONTENT-based message as the app's canonical shape because the
 * message parser, artifact/action pipeline, persistence, and rendering all read
 * `message.content` (a string). Adapters convert to/from the SDK's `UIMessage`
 * only at the `useChat` boundary (see `getMessageText`).
 */
export interface ChatMessage {
  id: string;
  role: 'system' | 'user' | 'assistant' | 'data';
  content: string;

  /** The model's visible thinking (reasoning parts), when a reasoning model is used. */
  reasoning?: string;
  createdAt?: Date;
  experimental_attachments?: Array<{ url: string; contentType?: string; name?: string }>;
}
