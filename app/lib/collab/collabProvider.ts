/**
 * collabProvider.ts
 *
 * A minimal Yjs WebSocket provider that connects to our CollabRoom Durable Object
 * via /api/collab/:projectId/ws. Implements the y-websocket client protocol.
 *
 * Exports:
 *  - createCollabProvider(doc, projectId, user) — returns a provider with .destroy()
 *  - CollabUser interface
 */
import { atom } from 'nanostores';
import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

export const collabConnectionStatus = atom<'connecting' | 'connected' | 'disconnected'>('disconnected');

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_SYNC_STEP1 = 0;
const MESSAGE_SYNC_STEP2 = 1;
const MESSAGE_UPDATE = 2;

export interface CollabUser {
  name: string;
  color: string;
  userId: number;
}

export interface CollabProvider {
  awareness: awarenessProtocol.Awareness;
  destroy: () => void;
}

const CURSOR_COLORS = [
  '#7c3aed', '#2563eb', '#059669', '#d97706', '#dc2626',
  '#7e22ce', '#1d4ed8', '#047857', '#b45309', '#b91c1c',
];

function pickColor(userId: number): string {
  return CURSOR_COLORS[userId % CURSOR_COLORS.length];
}

async function collabRouteHealthy(projectId: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/container/${projectId}/status?health=collab`, { method: 'GET' });
    const payload = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return Boolean(res.ok && payload?.ok);
  } catch {
    return false;
  }
}

export function createCollabProvider(
  doc: Y.Doc,
  projectId: string,
  user: CollabUser,
): CollabProvider {
  const awareness = new awarenessProtocol.Awareness(doc);

  // Set local user state
  awareness.setLocalStateField('user', {
    name: user.name,
    color: pickColor(user.userId),
  });

  let ws: WebSocket | null = null;
  let destroyed = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempt = 0;

  async function connect() {
    if (destroyed) return;
    collabConnectionStatus.set('connecting');

    const healthy = await collabRouteHealthy(projectId);
    if (!healthy) {
      collabConnectionStatus.set('disconnected');
      if (!destroyed) {
        const delay = Math.min(1000 * Math.pow(1.5, reconnectAttempt), 30000);
        reconnectAttempt++;
        reconnectTimer = setTimeout(() => {
          void connect();
        }, delay);
      }
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${window.location.host}/api/collab/${projectId}/ws`);
    ws.binaryType = 'arraybuffer';

    ws.addEventListener('open', () => {
      reconnectAttempt = 0;
      collabConnectionStatus.set('connected');
      // Send SyncStep1
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      encoding.writeVarUint(encoder, MESSAGE_SYNC_STEP1);
      encoding.writeVarUint8Array(encoder, Y.encodeStateVector(doc));
      ws!.send(encoding.toUint8Array(encoder));

      // Send local awareness
      const awarenessEncoder = encoding.createEncoder();
      encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        awarenessEncoder,
        awarenessProtocol.encodeAwarenessUpdate(awareness, [doc.clientID]),
      );
      ws!.send(encoding.toUint8Array(awarenessEncoder));
    });

    ws.addEventListener('message', (event: MessageEvent<ArrayBuffer>) => {
      const data = new Uint8Array(event.data);
      const decoder = decoding.createDecoder(data);
      const messageType = decoding.readVarUint(decoder);

      if (messageType === MESSAGE_SYNC) {
        const syncType = decoding.readVarUint(decoder);

        if (syncType === MESSAGE_SYNC_STEP1) {
          // Server sent SyncStep1: read their state vector, reply with SyncStep2
          const remoteStateVector = decoding.readVarUint8Array(decoder);
          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, MESSAGE_SYNC);
          encoding.writeVarUint(encoder, MESSAGE_SYNC_STEP2);
          encoding.writeVarUint8Array(encoder, Y.encodeStateAsUpdate(doc, remoteStateVector));
          ws!.send(encoding.toUint8Array(encoder));
        } else if (syncType === MESSAGE_SYNC_STEP2 || syncType === MESSAGE_UPDATE) {
          // Server sent doc update — apply it
          const update = decoding.readVarUint8Array(decoder);
          Y.applyUpdate(doc, update, 'remote');
        }
      } else if (messageType === MESSAGE_AWARENESS) {
        const update = decoding.readVarUint8Array(decoder);
        awarenessProtocol.applyAwarenessUpdate(awareness, update, 'remote');
      }
    });

    ws.addEventListener('close', () => {
      collabConnectionStatus.set('disconnected');
      if (destroyed) return;
      // Exponential backoff reconnect (max 30s)
      const delay = Math.min(1000 * Math.pow(1.5, reconnectAttempt), 30000);
      reconnectAttempt++;
      reconnectTimer = setTimeout(() => {
        void connect();
      }, delay);
    });

    ws.addEventListener('error', () => {
      ws?.close();
    });
  }

  // When the local doc changes, send the update to the server
  const docUpdateHandler = (update: Uint8Array, origin: unknown) => {
    if (origin === 'remote' || ws?.readyState !== WebSocket.OPEN) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    encoding.writeVarUint(encoder, MESSAGE_UPDATE);
    encoding.writeVarUint8Array(encoder, update);
    ws.send(encoding.toUint8Array(encoder));
  };

  // When local awareness changes, send it
  const awarenessUpdateHandler = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }) => {
    const changedClients = [...added, ...updated, ...removed];
    if (ws?.readyState !== WebSocket.OPEN) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(awareness, changedClients),
    );
    ws.send(encoding.toUint8Array(encoder));
  };

  doc.on('update', docUpdateHandler);
  awareness.on('update', awarenessUpdateHandler);

  void connect();

  return {
    awareness,
    destroy() {
      destroyed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      doc.off('update', docUpdateHandler);
      awareness.off('update', awarenessUpdateHandler);
      awarenessProtocol.removeAwarenessStates(awareness, [doc.clientID], 'destroy');
      ws?.close();
      awareness.destroy();
    },
  };
}
