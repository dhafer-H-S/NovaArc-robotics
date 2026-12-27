import { atom } from 'nanostores';

/**
 * The mix_id of the currently active project.
 * Set by useChatHistory when a chat/project is loaded.
 * Read by WorkbenchStore to create ActionRunner, FilesStore, etc.
 */
export const currentProjectId = atom<string | null>(null);

/** Human-readable title of the current project (set by useChatHistory). */
export const currentProjectName = atom<string | null>(null);
