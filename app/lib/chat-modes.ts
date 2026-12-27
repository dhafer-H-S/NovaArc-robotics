/**
 * Chat Mode registry — HOW the assistant should behave on a turn, independent of
 * WHAT kind of artifact it builds (that is the Build Mode, see `build-modes.ts`).
 *
 *  - `agent` — the default. Plan silently and build immediately (legacy behavior).
 *  - `plan`  — interview the user with clickable clarifying questions, produce a
 *              written plan, and build only after the user approves.
 *  - `ask`   — discuss / explain / advise only. NEVER writes files or runs commands.
 *
 * This file is framework- and server-free so it can be imported by BOTH the client
 * (to render the picker) and the server (to look up the per-mode SYSTEM PROMPT in
 * `app/lib/.server/llm/skills/chat-modes.ts`, keyed by the same ids).
 */

export type ChatMode = 'agent' | 'plan' | 'ask';

export interface ChatModeMeta {
  id: ChatMode;
  /** Short label shown in the picker. */
  label: string;
  /** Phosphor icon class (UnoCSS `i-ph:*`). */
  icon: string;
  /** One-line description shown in the picker / tooltips. */
  description: string;
}

/** The selectable chat modes, in display order. `agent` is the default. */
export const CHAT_MODES: ChatModeMeta[] = [
  {
    id: 'agent',
    label: 'Agent',
    icon: 'i-ph:lightning-bold',
    description: 'Plan and build right away.',
  },
  {
    id: 'plan',
    label: 'Plan',
    icon: 'i-ph:list-checks-bold',
    description: 'Answer a few questions, review a plan, then build.',
  },
  {
    id: 'ask',
    label: 'Ask',
    icon: 'i-ph:chat-circle-dots-bold',
    description: 'Discuss and get advice — nothing is built.',
  },
];

export const DEFAULT_CHAT_MODE: ChatMode = 'agent';

const CHAT_MODE_IDS = new Set<ChatMode>(CHAT_MODES.map((m) => m.id));

/** Narrow an arbitrary string to a valid ChatMode, defaulting to 'agent'. */
export function normalizeChatMode(value: string | null | undefined): ChatMode {
  const v = (value ?? '').trim().toLowerCase();
  // Back-compat: the old atom used 'standard' for the default build behavior.
  if (v === 'standard') return 'agent';
  return CHAT_MODE_IDS.has(v as ChatMode) ? (v as ChatMode) : DEFAULT_CHAT_MODE;
}

export function getChatModeMeta(mode: ChatMode): ChatModeMeta | null {
  return CHAT_MODES.find((m) => m.id === mode) ?? null;
}
