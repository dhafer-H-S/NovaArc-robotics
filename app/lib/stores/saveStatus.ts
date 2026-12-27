import { atom } from 'nanostores';

/**
 * Tracks the current server-save state for the active project.
 * - 'idle'   → no pending save, last save was successful (or no save yet)
 * - 'saving' → a save fetch is in-flight
 * - 'saved'  → last save completed successfully (resets to 'idle' after 3 s)
 * - 'error'  → last save failed (network error or non-ok response)
 */
export type SaveStatusValue = 'idle' | 'saving' | 'saved' | 'error';

export const saveStatus = atom<SaveStatusValue>('idle');
