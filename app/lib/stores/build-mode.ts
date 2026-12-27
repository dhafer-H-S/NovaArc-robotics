import { atom } from 'nanostores';
import type { BuildMode } from '~/lib/build-modes';

/**
 * Active BUILD MODE for the current project's chat session.
 *
 * Seeded from the project row (set on the home composer) when the chat loads, and
 * mutated by the in-chat build-mode picker. Its value is attached to every chat
 * request so `api.chat.ts` injects the matching build contract and persists changes
 * back to the project.
 */
export const buildModeStore = atom<BuildMode>('auto');
