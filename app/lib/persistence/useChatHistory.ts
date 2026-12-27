import { useLoaderData, useNavigate } from '@remix-run/react';
import { useState, useEffect, useRef } from 'react';
import { atom } from 'nanostores';
import type { ChatMessage as Message } from '~/types/chat';
import { toast } from 'react-toastify';
import { workbenchStore } from '~/lib/stores/workbench';
import { saveStatus } from '~/lib/stores/saveStatus';
import { WORK_DIR } from '~/utils/constants';
import { fetchWithRetry } from '~/utils/fetchWithRetry';
import { getMessages, getNextId, getUrlId, openDatabase, setMessages } from './db';

/** Debounce window for file-change auto-saves. Short enough to feel instant, long enough to coalesce rapid edits. */
const FILE_AUTOSAVE_DEBOUNCE_MS = 600;

export interface ChatHistoryItem {
  id: string;
  urlId?: string;
  description?: string;
  messages: Message[];
  timestamp: string;

  /** snapshot of all project source files at save time (path → content) */
  files?: Record<string, string>;
}

const persistenceEnabled = !import.meta.env.VITE_DISABLE_PERSISTENCE;

export const db = persistenceEnabled ? await openDatabase() : undefined;

export const chatId = atom<string | undefined>(undefined);
export const description = atom<string | undefined>(undefined);

export function useChatHistory() {
  const navigate = useNavigate();
  const { id: mixedId, seedPrompt, hasServerFiles, hasServerMessages } = useLoaderData<{ id?: string; seedPrompt?: string | null; hasServerFiles?: boolean; hasServerMessages?: boolean }>();

  const [initialMessages, setInitialMessages] = useState<Message[]>([]);
  const [ready, setReady] = useState<boolean>(false);
  const [urlId, setUrlId] = useState<string | undefined>();

  /** Latest messages, kept in a ref so the files-subscription can read them without re-subscribing. */
  const lastMessagesRef = useRef<Message[]>([]);
  /**
   * True while a snapshot restore (applySnapshot / restoreFromServer) is writing
   * files to the workbench store.  The file-subscription autosave deliberately
   * skips saves during this window — the data already exists in R2 and a redundant
   * save attempt on page load can fail if the session hasn't fully hydrated yet.
   */
  const isRestoringRef = useRef(false);
  const urlIdRef = useRef<string | undefined>(undefined);
  urlIdRef.current = urlId;

  /** Prevents the D1 title PATCH from firing more than once per project session. */
  const titleSyncedRef = useRef(false);
  /**
   * Debounce timer for R2 message saves inside storeMessageHistory.
   * storeMessageHistory is called on every streaming token; we only write to R2
   * after 1 s of no new calls so we don't fire hundreds of concurrent POSTs.
   */
  const msgSaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!db) {
      setReady(true);

      if (persistenceEnabled) {
        toast.error(`Chat persistence is unavailable`);
      }

      return;
    }

    if (mixedId) {
      // Always set the project ID upfront so ActionRunner uses the correct container
      // for both new projects (no history) and existing projects being resumed.
      if (mixedId.startsWith('p_')) {
        workbenchStore.setProjectId(mixedId);
      }

      getMessages(db, mixedId)
        .then(async (storedMessages) => {
          if (storedMessages && storedMessages.messages.length > 0) {
            // Mark restore in-progress BEFORE setting messages/files.
            // This prevents the file-subscription autosave from firing during
            // the message-parser replay and applySnapshot phases.
            isRestoringRef.current = true;
            setInitialMessages(storedMessages.messages);
            lastMessagesRef.current = storedMessages.messages;
            setUrlId(storedMessages.urlId);
            description.set(storedMessages.description);
            chatId.set(storedMessages.id);

            // Session-agnostic reconciliation: IndexedDB is only a fast local
            // cache, never the source of truth. For server-backed projects (p_…)
            // pull the DB's message history and adopt it when it is ahead of the
            // local cache — otherwise a second browser (or device) with stale
            // IndexedDB would never see messages added elsewhere.
            if (mixedId.startsWith('p_')) {
              try {
                const res = await fetchWithRetry(
                  `/api/project/${mixedId}/files`,
                  { cache: 'no-store' },
                  { label: 'load-reconcile', retries: 2 },
                );

                if (res.ok) {
                  const serverData = await res.json<{ messages: Message[] | null }>();
                  const serverMessages = serverData.messages ?? [];

                  if (serverMessages.length > storedMessages.messages.length) {
                    // Server is ahead — another browser/device added messages. Adopt them.
                    setInitialMessages(serverMessages);
                    lastMessagesRef.current = serverMessages;

                    // Refresh the local cache so subsequent same-browser loads match.
                    setMessages(
                      db,
                      storedMessages.id,
                      serverMessages,
                      storedMessages.urlId,
                      storedMessages.description,
                      storedMessages.files,
                    ).catch(() => undefined);
                  } else if (storedMessages.messages.length > serverMessages.length) {
                    // Local cache is AHEAD of the server — a previous save failed and
                    // these messages are trapped in this browser's IndexedDB. Re-upload
                    // them so other browsers/devices can see the full history
                    // (self-healing: recovers data that a dropped save would otherwise lose).
                    fetchWithRetry(
                      `/api/project/${mixedId}/files`,
                      {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ messages: storedMessages.messages }),
                      },
                      { label: 'load-resync', retries: 2 },
                    )
                      .then(async (resync) => {
                        if (!resync.ok) {
                          const detail = await resync.text().catch(() => '');
                          console.error(
                            `[Load] local→server message resync failed (HTTP ${resync.status}) for ${mixedId}: ${detail}`,
                          );
                        }
                      })
                      .catch((err) => console.error('[Load] local→server message resync failed (network):', err));
                  }
                } else {
                  console.error(`[Load] message reconciliation got HTTP ${res.status} for ${mixedId}`);
                }
              } catch (err) {
                // Offline / transient — fall back to the local cache we already set.
                console.error('[Load] server message reconciliation failed:', err);
              }
            }

            workbenchStore.showWorkbench.set(true);
            // Open on the Files/Code view, not a blank preview. The live preview
            // reveals itself (via the buildPhase gate) once the restored project's
            // dev server is serving — Workbench.client switches the tab on 'ready'.
            workbenchStore.currentView.set('code');
            workbenchStore.markVerifying();

            /**
             * Auto-start the dev server once files have been restored by the parser replay.
             * Kick off immediately, then poll every 2 s in case files are still being
             * written to the WebContainer (message-parser replay is async).
             */
            workbenchStore.ensureDevServerRunning().catch(() => undefined);

            let attempts = 0;
            const startTimer = window.setInterval(() => {
              attempts += 1;

              workbenchStore.ensureDevServerRunning().catch(() => undefined);

              if (attempts >= 20 || workbenchStore.previews.get().some((p) => p.ready)) {
                window.clearInterval(startTimer);
              }
            }, 2000);

            /**
             * If we have a saved file snapshot, write it to WebContainer after the
             * message-parser replay has finished writing its file actions.
             * We detect "replay done" by watching the files map: once files appear
             * and then stop changing for 800 ms, we apply the snapshot on top —
             * which preserves any user edits that happened after the last LLM response.
             *
             * For server-backed projects (p_…) we run this path even when the local
             * IndexedDB snapshot has no files: R2 is the source of truth and may hold
             * manual fixes/edits that were never cached in this browser. Replaying
             * from messages alone would regenerate stale, pre-fix code — which is why
             * "fixed" errors used to reappear after reopening on another session.
             */
            const hasLocalFileSnapshot = !!(storedMessages.files && Object.keys(storedMessages.files).length > 0);
            if (hasLocalFileSnapshot || mixedId.startsWith('p_')) {
              const savedFiles = storedMessages.files ?? {};

              let debounceTimer: ReturnType<typeof setTimeout> | undefined;
              let applied = false;

              const applySnapshot = async () => {
                if (applied) {
                  return;
                }

                applied = true;
                clearTimeout(debounceTimer);
                clearTimeout(maxTimer);
                unsubFiles();

                const projectId = mixedId;

                if (!projectId) return;

                // Block the file-subscription autosave while we write restored files
                isRestoringRef.current = true;

                // Always fetch the freshest file state from R2 (authoritative source).
                // R2 is written first in storeMessageHistory and on pagehide, so it
                // always has the latest files even if IndexedDB is stale.
                // Falls back to the IndexedDB snapshot only if the network request fails.
                let filesToApply: Record<string, string> = savedFiles;

                try {
                  const r2Res = await fetch(`/api/project/${projectId}/files`, { cache: 'no-store' });

                  if (r2Res.ok) {
                    const r2Data = await r2Res.json<{ files: Record<string, string> | null }>();

                    if (r2Data.files && Object.keys(r2Data.files).length > 0) {
                      filesToApply = r2Data.files;

                      // Sync the fresher R2 state into the in-memory workbench store so
                      // the code editor also reflects the latest saved files.
                      for (const [path, content] of Object.entries(filesToApply)) {
                        workbenchStore.files.setKey(path, { type: 'file', content, isBinary: false });
                      }
                    }
                  }
                } catch {
                  // Network unavailable — fall back to IndexedDB snapshot
                }

                for (const [absPath, content] of Object.entries(filesToApply)) {
                  // Normalize the path — strip leading WORK_DIR or similar prefixes
                  const rel = absPath.replace(new RegExp(`^${WORK_DIR.replace(/\//g, '\\/')}\\/`), '').replace(/^\/+/, '');

                  if (!rel) {
                    continue;
                  }

                  try {
                    await fetch(
                      `/api/container/${projectId}/file?path=${encodeURIComponent('/' + rel)}`,
                      {
                        method: 'PUT',
                        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
                        body: content,
                      },
                    );
                  } catch {
                    // ignore individual write errors
                  }
                }

                // Trigger a preview iframe reload now that the container has the
                // latest files applied — gives Vite a moment to detect changes.
                workbenchStore.lastArtifactClosedAt.set(Date.now());

                // Allow autosave again — user edits from here on should be saved.
                // Use a generous buffer (2 s) so any trailing message-parser replay
                // writes are also covered before the save subscription re-arms.
                setTimeout(() => { isRestoringRef.current = false; }, 2000);
              };

              const unsubFiles = workbenchStore.files.subscribe((fileMap) => {
                if (Object.keys(fileMap).length === 0) {
                  return;
                }

                /** debounce: wait 800 ms after the last file change from replay */
                clearTimeout(debounceTimer);
                debounceTimer = setTimeout(applySnapshot, 800);
              });

              /** safety net: apply after 8 s even if the replay never populates files */
              const maxTimer = setTimeout(applySnapshot, 8000);
            }
          } else {
            // No local IndexedDB history. If the server has files or messages,
            // restore from it so the project doesn't re-generate.
            if ((hasServerFiles || hasServerMessages) && mixedId?.startsWith('p_')) {
              isRestoringRef.current = true;
              const restored = await restoreFromServer(mixedId);
              setTimeout(() => { isRestoringRef.current = false; }, 2000);

              // Restore chat message history from server
              if (restored.messages && restored.messages.length > 0) {
                setInitialMessages(restored.messages);
                lastMessagesRef.current = restored.messages;
                chatId.set(mixedId);
                description.set(restored.description ?? undefined);

                workbenchStore.showWorkbench.set(true);
                workbenchStore.markVerifying();

                // Cache in IndexedDB so subsequent same-browser loads are instant
                if (db) {
                  setMessages(
                    db,
                    mixedId,
                    restored.messages,
                    undefined,
                    restored.description ?? undefined,
                    restored.files ?? {},
                  ).catch(() => undefined);
                }
              }
            } else {
              // New project with no history yet — reset stale atoms so the next
              // storeMessageHistory call can derive a fresh description/chatId.
              description.set(undefined);
              chatId.set(undefined);
            }
          }

          setReady(true);
        })
        .catch((error) => {
          toast.error(error.message);
        });
    }
  }, []);

  /**
   * Autosave file edits between LLM turns. The message-driven save only fires when a new message arrives,
   * so without this every manual edit in the workbench would be lost on reload until the next AI reply.
   * Also pushes a server-side snapshot to D1 so any device can restore the project.
   */
  useEffect(() => {
    if (!db) {
      return undefined;
    }

    let debounceTimer: ReturnType<typeof setTimeout> | undefined;
    let serverSaveTimer: ReturnType<typeof setTimeout> | undefined;

    const unsub = workbenchStore.files.subscribe(() => {
      // Also skip saves while a snapshot restore is writing files — the data is
      // already in R2 and a premature save on page load risks a false-positive error.
      if (!chatId.get() || lastMessagesRef.current.length === 0 || isRestoringRef.current) {
        return;
      }

      clearTimeout(debounceTimer);
      clearTimeout(serverSaveTimer);

      debounceTimer = setTimeout(() => {
        const files = collectProjectFiles();
        setMessages(
          db,
          chatId.get() as string,
          lastMessagesRef.current,
          urlIdRef.current,
          description.get(),
          files,
        ).catch(() => undefined);
      }, FILE_AUTOSAVE_DEBOUNCE_MS);

      // Push to R2 with a longer debounce (3 s) to avoid spamming the server.
      // The pagehide handler below covers any unsaved edits when the tab closes
      // before this 3-second window has elapsed.
      if (mixedId?.startsWith('p_')) {
        serverSaveTimer = setTimeout(async () => {
          const files = collectProjectFiles();
          if (Object.keys(files).length === 0) return;

          const messages = lastMessagesRef.current;
          saveStatus.set('saving');

          try {
            const bodyStr = JSON.stringify({ files, ...(messages.length > 0 ? { messages } : {}) });
            const isLarge = bodyStr.length > 50_000;
            const res = await fetchWithRetry(
              `/api/project/${mixedId}/files`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: bodyStr,
                keepalive: !isLarge,
              },
              { label: 'autosave-files' },
            );

            if (res.ok) {
              saveStatus.set('saved');
              // Reset to idle after 3 s so the indicator fades away
              setTimeout(() => saveStatus.set('idle'), 3000);

              // A fresh successful save supersedes any pending retry payload.
              clearRetrySave(mixedId);

              // Also save a version checkpoint so manual edits show up in version history.
              if (messages.length > 0) {
                createCheckpoint(mixedId, {
                  label: description.get() ?? 'Manual edit',
                  files,
                  messageCount: messages.length,
                });
              }
            } else {
              saveStatus.set('error');
              // Background file saves are silent in the UI — the badge shows status.
              // The full server error is read and logged so it is diagnosable.
              const detail = await res.text().catch(() => '');
              console.error(`[AutoSave] files save failed after retries (HTTP ${res.status}): ${detail}`);
              // Keep retrying with backoff so the edit is not dropped until reload.
              scheduleRetrySave(mixedId, { files, ...(messages.length > 0 ? { messages } : {}) });
            }
          } catch (err) {
            saveStatus.set('error');
            console.error('[AutoSave] files save failed after retries (network):', err);
            scheduleRetrySave(mixedId, { files, ...(messages.length > 0 ? { messages } : {}) });
          }
        }, 3000);
      }
    });

    // Emergency R2 save when the tab is hidden, closed, or navigated away.
    // keepalive guarantees the fetch completes even as the browser tears down
    // the page — bridges any gap between the last edit and the 3-second debounce.
    const handlePageHide = () => {
      if (!mixedId?.startsWith('p_')) return;

      // Cancel any pending debounced saves — we're about to do a final save here.
      clearTimeout(debounceTimer);
      clearTimeout(serverSaveTimer);
      clearTimeout(msgSaveTimerRef.current);

      const files = collectProjectFiles();
      const messages = lastMessagesRef.current;

      // Always save messages if we have them; save files only if non-empty.
      // Use a size guard so the keepalive body stays under the browser 64 KB limit:
      // if the combined payload is too large, send messages only (files were already
      // flushed by the 3-second debounce).
      if (Object.keys(files).length === 0 && messages.length === 0) return;

      let payload: { files?: Record<string, string>; messages?: Message[] };
      const hasFiles = Object.keys(files).length > 0;
      const combined = hasFiles ? JSON.stringify({ files, messages }) : JSON.stringify({ messages });

      if (combined.length > 50_000 && hasFiles) {
        // Body too large for keepalive — drop files (saved by debounce) and keep messages
        payload = messages.length > 0 ? { messages } : { files };
      } else {
        payload = { ...(hasFiles ? { files } : {}), ...(messages.length > 0 ? { messages } : {}) };
      }

      if (!payload.files && !payload.messages) return;

      // keepalive bodies over ~64 KB throw a synchronous TypeError. Guard with
      // try/catch (and a .catch for async failures) so a final-save attempt can
      // never bubble an uncaught error out of the pagehide handler. The 3-second
      // debounce above has already flushed larger payloads by this point.
      try {
        fetch(`/api/project/${mixedId}/files`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          keepalive: true,
        }).catch(() => undefined);
      } catch (err) {
        console.error('[Save] pagehide final save could not be dispatched:', err);
      }
    };

    window.addEventListener('pagehide', handlePageHide);

    return () => {
      clearTimeout(debounceTimer);
      clearTimeout(serverSaveTimer);
      window.removeEventListener('pagehide', handlePageHide);
      unsub();
    };
  }, [mixedId]);

  /**
   * Immediate forced save when an AI turn finishes (workbenchStore.requestFlushSave,
   * fired from onArtifactClose). The debounced autosaves can be lost if the user
   * reloads in the 1–3s window right after an edit; this writes the freshest
   * files + messages to R2/D1 straight away so AI-requested changes are never lost.
   */
  useEffect(() => {
    if (!mixedId?.startsWith('p_')) {
      return undefined;
    }

    let lastSeen = workbenchStore.flushSaveRequest.get();

    const unsub = workbenchStore.flushSaveRequest.subscribe((value) => {
      if (value === lastSeen || value === 0) {
        return;
      }
      lastSeen = value;

      if (isRestoringRef.current) {
        return;
      }

      const files = collectProjectFiles();
      const messages = lastMessagesRef.current;
      if (Object.keys(files).length === 0 && messages.length === 0) {
        return;
      }

      const payload: { files?: Record<string, string>; messages?: Message[] } = {};
      if (Object.keys(files).length > 0) payload.files = files;
      if (messages.length > 0) payload.messages = messages;

      saveStatus.set('saving');
      fetchWithRetry(
        `/api/project/${mixedId}/files`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        { label: 'flush-save' },
      )
        .then((res) => {
          if (res.ok) {
            saveStatus.set('saved');
            setTimeout(() => saveStatus.set('idle'), 3000);
            clearRetrySave(mixedId);
            if (payload.files && messages.length > 0) {
              createCheckpoint(mixedId, {
                label: description.get() ?? 'Update',
                files,
                messageCount: messages.length,
              });
            }
          } else {
            saveStatus.set('error');
            scheduleRetrySave(mixedId, payload);
          }
        })
        .catch(() => {
          saveStatus.set('error');
          scheduleRetrySave(mixedId, payload);
        });
    });

    return () => unsub();
  }, [mixedId]);

  return {
    ready: !mixedId || ready,
    initialMessages,
    seedPrompt: seedPrompt ?? null,
    hasServerFiles: !!hasServerFiles,
    hasServerMessages: !!hasServerMessages,
    storeMessageHistory: async (messages: Message[]) => {
      if (!db || messages.length === 0) {
        return;
      }

      lastMessagesRef.current = messages;

      const { firstArtifact } = workbenchStore;

      if (!urlId && firstArtifact?.id) {
        const newUrlId = await getUrlId(db, firstArtifact.id);

        // Only change the URL if we're not anchored to a D1 project
        if (!mixedId) {
          navigateChat(newUrlId);
        }

        setUrlId(newUrlId);
      }

      if (!description.get() && firstArtifact?.title) {
        description.set(firstArtifact?.title);
      }

      // Sync AI-generated title to D1 — fire exactly once per project session
      if (mixedId && firstArtifact?.title && !titleSyncedRef.current) {
        titleSyncedRef.current = true;
        fetch(`/api/projects/${mixedId}/title`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: firstArtifact.title }),
          keepalive: true,
        }).catch(() => undefined);
      }

      if (initialMessages.length === 0 && !chatId.get()) {
        // Anchor to the D1 project ID when available; otherwise generate a local key
        const nextId = mixedId ?? (await getNextId(db));

        chatId.set(nextId);

        if (!urlId && !mixedId) {
          navigateChat(nextId);
        }
      }

      const files = collectProjectFiles();

      // ─── Debounced R2 save ──────────────────────────────────────────────────
      // storeMessageHistory is called on every streaming token while the AI is
      // responding.  Firing a fetch on every call would send hundreds of
      // concurrent POSTs and risk exceeding the browser keepalive body limit
      // (64 KB) when messages include many source files.
      //
      // Instead we debounce: schedule a save 1 s after the last call, which
      // means the write happens once per AI turn (after streaming stops).
      // The pagehide handler below covers abrupt tab closes.
      if (mixedId?.startsWith('p_')) {
        clearTimeout(msgSaveTimerRef.current);
        saveStatus.set('saving');
        msgSaveTimerRef.current = setTimeout(async () => {
          const currentMessages = lastMessagesRef.current;
          const currentFiles = collectProjectFiles();

          const payload: { messages: Message[]; files?: Record<string, string> } = {
            messages: currentMessages,
          };
          if (Object.keys(currentFiles).length > 0) payload.files = currentFiles;

          try {
            const bodyStr = JSON.stringify(payload);
            // Large payloads (generated projects with many files) exceed the
            // browser's 64 KB keepalive limit and throw TypeError: Failed to
            // fetch.  For those, omit keepalive — the request will complete
            // normally, just won't survive a tab close (pagehide covers that).
            const isLarge = bodyStr.length > 50_000;

            const res = await fetchWithRetry(
              `/api/project/${mixedId}/files`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: bodyStr,
                keepalive: !isLarge,
              },
              { label: 'save-messages' },
            );

            if (res.ok) {
              saveStatus.set('saved');
              setTimeout(() => saveStatus.set('idle'), 3000);

              // A fresh successful save supersedes any pending retry payload.
              clearRetrySave(mixedId);

              // Versioned checkpoint — created with retry after a successful save
              // so version history reliably reflects each AI turn.
              if (Object.keys(currentFiles).length > 0) {
                createCheckpoint(mixedId, {
                  label: description.get() ?? firstArtifact?.title ?? 'Checkpoint',
                  files: currentFiles,
                  messageCount: currentMessages.length,
                });
              }
            } else {
              saveStatus.set('error');
              const detail = await res.text().catch(() => '');
              console.error(`[Save] messages save failed after retries (HTTP ${res.status}) for ${mixedId}: ${detail}`);
              // Keep retrying with backoff so the AI turn is not lost until reload.
              scheduleRetrySave(mixedId, payload);
            }
          } catch (err) {
            saveStatus.set('error');
            console.error('[Save] messages save failed after retries (network):', err);
            scheduleRetrySave(mixedId, payload);
          }
        }, 1000);
      }
      // ───────────────────────────────────────────────────────────────────────

      await setMessages(db, chatId.get() as string, messages, urlId, description.get(), files);
    },
  };
}

/**
 * Restore project files + message history from the server-side snapshot.
 * Used when a project is opened on a browser with no IndexedDB history
 * (e.g. different device, incognito, or cleared browser data).
 * Writes files to the container, then starts the dev server — no AI re-run.
 */
async function restoreFromServer(projectId: string): Promise<{
  messages: import('~/types/chat').ChatMessage[] | null;
  files: Record<string, string> | null;
  description: string | null;
}> {
  try {
    const res = await fetch(`/api/project/${projectId}/files`);

    if (!res.ok) return { messages: null, files: null, description: null };

    const { files, messages, description } = await res.json<{
      files: Record<string, string> | null;
      messages: import('~/types/chat').ChatMessage[] | null;
      description: string | null;
    }>();

    // Write all files to the container
    if (files && Object.keys(files).length > 0) {
      await Promise.allSettled(
        Object.entries(files).map(([absPath, content]) => {
          const rel = absPath
            .replace(new RegExp(`^${WORK_DIR.replace(/\//g, '\\/')}\\/`), '')
            .replace(/^\/+/, '');

          if (!rel) return Promise.resolve();

          return fetch(`/api/container/${projectId}/file?path=${encodeURIComponent('/' + rel)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            body: content,
          });
        }),
      );

      // Also populate the in-memory file store so the workbench shows the files
      for (const [path, content] of Object.entries(files)) {
        workbenchStore.files.setKey(path, { type: 'file', content, isBinary: false });
      }
    }

    workbenchStore.showWorkbench.set(true);

    // Start the dev server
    workbenchStore.ensureDevServerRunning().catch(() => undefined);

    return { messages: messages ?? null, files: files ?? null, description: description ?? null };
  } catch {
    return { messages: null, files: null, description: null };
  }
}

/**
 * Snapshot every editable project file in the workbench. We persist binary files too (as their
 * already-decoded string content from the workbench store) so nothing is silently dropped — the only
 * skips are vendored dirs (node_modules, .git) which are reinstalled on reload.
 */
export function collectProjectFiles(): Record<string, string> {
  const rawFiles = workbenchStore.files.get();
  const files: Record<string, string> = {};

  for (const [path, dirent] of Object.entries(rawFiles)) {
    if (!dirent || dirent.type !== 'file') {
      continue;
    }

    if (path.includes('/node_modules/') || path.includes('/.git/')) {
      continue;
    }

    files[path] = dirent.content;
  }

  return files;
}

/**
 * Longer-horizon retry for a failed project save. `fetchWithRetry` already
 * covers transient blips within a single save attempt; this covers sustained
 * outages (e.g. the DB/network was down for several seconds) so a failed save
 * is re-attempted with exponential backoff instead of being silently dropped
 * until the next page load. A subsequent successful save cancels the pending
 * retry (via clearRetrySave) so a stale payload can never overwrite newer data.
 */
const _retrySaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function clearRetrySave(projectId: string): void {
  const existing = _retrySaveTimers.get(projectId);
  if (existing) {
    clearTimeout(existing);
    _retrySaveTimers.delete(projectId);
  }
}

export function scheduleRetrySave(
  projectId: string,
  payload: { files?: Record<string, string>; messages?: Message[] },
  attempt = 1,
): void {
  const MAX_ATTEMPTS = 5;

  if (!projectId || (!payload.files && !payload.messages)) {
    return;
  }

  if (attempt > MAX_ATTEMPTS) {
    console.error(`[Save] retry gave up for ${projectId} after ${MAX_ATTEMPTS} attempts — data is still cached locally and will resync on next load`);
    return;
  }

  // Cancel any previously-scheduled retry; the newest payload supersedes it.
  clearRetrySave(projectId);

  // 2s, 4s, 8s, 16s, capped at 30s.
  const delay = Math.min(30_000, 2_000 * 2 ** (attempt - 1));

  const timer = setTimeout(async () => {
    _retrySaveTimers.delete(projectId);
    try {
      const res = await fetch(`/api/project/${projectId}/files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        saveStatus.set('saved');
        setTimeout(() => saveStatus.set('idle'), 3000);
      } else {
        const detail = await res.text().catch(() => '');
        console.error(`[Save] retry attempt ${attempt} failed (HTTP ${res.status}) for ${projectId}: ${detail}`);
        scheduleRetrySave(projectId, payload, attempt + 1);
      }
    } catch (err) {
      console.error(`[Save] retry attempt ${attempt} failed (network) for ${projectId}:`, err);
      scheduleRetrySave(projectId, payload, attempt + 1);
    }
  }, delay);

  _retrySaveTimers.set(projectId, timer);
}

/**
 * Create a version-history checkpoint for a project. Used after a successful
 * file/message save so version history reliably reflects each meaningful change.
 * Retries transient failures and logs the full cause — checkpoint creation is
 * non-blocking for the UI but must not silently disappear on a flaky network.
 */
export function createCheckpoint(
  projectId: string,
  payload: { label: string; files: Record<string, string>; messageCount: number },
): void {
  if (!projectId || Object.keys(payload.files).length === 0) {
    return;
  }

  fetchWithRetry(
    `/api/projects/${projectId}/checkpoints`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    { label: 'checkpoint', retries: 2 },
  )
    .then(async (res) => {
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        console.error(`[Checkpoint] create failed (HTTP ${res.status}) for ${projectId}: ${detail}`);
      }
    })
    .catch((err) => console.error('[Checkpoint] create failed (network):', err));
}

function navigateChat(nextId: string) {
  /**
   * FIXME: Using the intended navigate function causes a rerender for <Chat /> that breaks the app.
   *
   * `navigate(`/chat/${nextId}`, { replace: true });`
   */
  const url = new URL(window.location.href);
  url.pathname = `/chat/${nextId}`;

  window.history.replaceState({}, '', url);
}
