import { atom, map } from 'nanostores';
import { type ChatMode, DEFAULT_CHAT_MODE } from '~/lib/chat-modes';

export const chatStore = map({
  started: false,
  aborted: false,
  showChat: true,
  truncated: false,
});

/**
 * Active chat mode (agent | plan | ask) — how the assistant behaves this turn.
 * Persists across messages within a session and is attached to every /api/chat
 * request. See `~/lib/chat-modes`.
 */
export type { ChatMode };
export const chatMode = atom<ChatMode>(DEFAULT_CHAT_MODE);

/**
 * Optionally-selected custom agent id for the builder chat. When set, the
 * project's builder chat routes through that user-created agent's brain instead
 * of the default modes. `null` = use the normal Agent/Plan/Ask flow. Reset per
 * project by the composer's agent selector.
 */
export const selectedAgentId = atom<string | null>(null);

