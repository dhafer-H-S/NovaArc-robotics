/**
 * Pending-media handoff store.
 *
 * The home composer creates a project via a server POST that redirects to the
 * chat page (a full document load). In-memory state and Object URLs don't survive
 * that, so when the user attaches images/videos on the home page we stash the raw
 * File blobs in IndexedDB and rehydrate them on the chat page to upload as project
 * assets (so they land in the Media panel and the build).
 *
 * Blobs survive in IndexedDB across navigation; this is a tiny single-store DB.
 */

const DB_NAME = 'novaArcPendingMedia';
const STORE = 'pending';
const KEY = 'handoff';

interface PendingMediaRecord {
  files: File[];
  createdAt: number;
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

/** Stash media File blobs for handoff to the chat page. Replaces any prior set. */
export async function savePendingMedia(files: File[]): Promise<void> {
  if (!files.length) return;
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ files, createdAt: Date.now() } as PendingMediaRecord, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
  db.close();
}

/** Load any stashed media (returns [] if none / expired). Does not clear. */
export async function loadPendingMedia(maxAgeMs = 5 * 60 * 1000): Promise<File[]> {
  const db = await openDb();
  if (!db) return [];
  const rec = await new Promise<PendingMediaRecord | undefined>((resolve) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(KEY);
    req.onsuccess = () => resolve(req.result as PendingMediaRecord | undefined);
    req.onerror = () => resolve(undefined);
  });
  db.close();
  if (!rec || !Array.isArray(rec.files) || rec.files.length === 0) return [];
  if (Date.now() - rec.createdAt > maxAgeMs) return [];
  return rec.files;
}

/** Clear the stashed media after it has been consumed. */
export async function clearPendingMedia(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
  db.close();
}
