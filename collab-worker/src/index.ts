/**
 * nova-arc-collab — lightweight Yjs WebSocket relay worker.
 *
 * Routes: GET /collab/:projectId  (WebSocket upgrade only)
 *
 * Each project gets its own CollabRoom Durable Object (keyed by projectId).
 * The CollabRoom implements the y-websocket server protocol so any
 * y-websocket or compatible client can connect directly.
 */
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { AudioJobRoom, type AudioJobEnv } from './audio-job';

export { AudioJobRoom };

// ── y-websocket message type constants ────────────────────────────────────────
const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;

// ── CollabRoom Durable Object ─────────────────────────────────────────────────

export class CollabRoom implements DurableObject {
  private state: DurableObjectState;
  private doc: Y.Doc;
  private awareness: awarenessProtocol.Awareness;

  constructor(state: DurableObjectState) {
    this.state = state;
    this.doc = new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.awareness.setLocalState(null); // server has no cursor

    // Restore persisted document state on cold-start
    this.state.blockConcurrencyWhile(async () => {
      const stored = await this.state.storage.get<ArrayBuffer>('yjsDoc');
      if (stored) {
        try {
          Y.applyUpdate(this.doc, new Uint8Array(stored));
        } catch { /* corrupt — start fresh */ }
      }
    });

    // Persist document after each local change
    this.doc.on('update', () => {
      const snapshot = Y.encodeStateAsUpdate(this.doc);
      this.state.storage.put('yjsDoc', snapshot.buffer);
    });

    // Broadcast awareness changes to all peers
    this.awareness.on(
      'update',
      ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }) => {
        const changedClients = [...added, ...updated, ...removed];
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(this.awareness, changedClients),
        );
        const msg = encoding.toUint8Array(encoder);
        for (const ws of this.state.getWebSockets()) {
          try { ws.send(msg); } catch { /* client gone */ }
        }
      },
    );
  }

  async fetch(request: Request): Promise<Response> {
    const upgrade = request.headers.get('Upgrade');
    if (upgrade?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const { 0: client, 1: server } = new WebSocketPair();
    // Hibernatable WebSocket — DO sleeps between messages
    this.state.acceptWebSocket(server);

    // Send initial SyncStep1 so client knows our state
    const syncEncoder = encoding.createEncoder();
    encoding.writeVarUint(syncEncoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(syncEncoder, this.doc);
    server.send(encoding.toUint8Array(syncEncoder));

    // Send current awareness states
    const awarenessStates = this.awareness.getStates();
    if (awarenessStates.size > 0) {
      const awarenessEncoder = encoding.createEncoder();
      encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        awarenessEncoder,
        awarenessProtocol.encodeAwarenessUpdate(
          this.awareness,
          Array.from(awarenessStates.keys()),
        ),
      );
      server.send(encoding.toUint8Array(awarenessEncoder));
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string) {
    if (typeof message === 'string') return;

    try {
      const data = new Uint8Array(message as ArrayBuffer);
      const decoder = decoding.createDecoder(data);
      const messageType = decoding.readVarUint(decoder);

      if (messageType === MESSAGE_SYNC) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        const syncMessageType = syncProtocol.readSyncMessage(decoder, encoder, this.doc, null);

        // Reply to sender (e.g. SyncStep2 or update ack)
        if (encoding.length(encoder) > 1) {
          ws.send(encoding.toUint8Array(encoder));
        }

        // If it was an update, broadcast to all other peers
        if (syncMessageType === 2 /* messageUpdate */) {
          this.broadcastUpdate(ws);
        }
      } else if (messageType === MESSAGE_AWARENESS) {
        const update = decoding.readVarUint8Array(decoder);
        awarenessProtocol.applyAwarenessUpdate(this.awareness, update, ws);

        // Re-broadcast to all other peers
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
        encoding.writeVarUint8Array(encoder, update);
        const msg = encoding.toUint8Array(encoder);
        for (const peer of this.state.getWebSockets()) {
          if (peer !== ws) {
            try { peer.send(msg); } catch { /* gone */ }
          }
        }
      }
    } catch (err) {
      console.error('[CollabRoom] message error:', err);
    }
  }

  async webSocketClose(ws: WebSocket) {
    const tags = ws.serializeAttachment() as { clientId?: number } | null;
    if (tags?.clientId !== undefined) {
      awarenessProtocol.removeAwarenessStates(this.awareness, [tags.clientId], 'disconnect');
    }
  }

  async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws);
  }

  private broadcastUpdate(sender: WebSocket) {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(this.doc));
    const msg = encoding.toUint8Array(encoder);
    for (const peer of this.state.getWebSockets()) {
      if (peer !== sender) {
        try { peer.send(msg); } catch { /* gone */ }
      }
    }
  }
}

// ── Main Worker ───────────────────────────────────────────────────────────────

export interface Env extends AudioJobEnv {
  COLLAB_ROOMS: DurableObjectNamespace<CollabRoom>;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    // Expect: /collab/:projectId
    const parts = url.pathname.split('/').filter(Boolean);
    const [segment, projectId] = parts;

    // GET /health → 200 JSON health check (for deployment probes and monitoring)
    if (segment === 'health' && !projectId && request.method === 'GET') {
      return Response.json({ ok: true, service: 'nova-arc-collab', ts: Date.now() });
    }

    // /audio-job/:projectId → enqueue a minimax/music-2.6 generation job on a DO
    // alarm (survives long generation, unlike Pages waitUntil). HTTP POST only.
    if (segment === 'audio-job') {
      if (!projectId || !/^[\w-]{1,128}$/.test(projectId)) {
        return new Response('invalid projectId', { status: 400 });
      }

      // Each asset gets its own DO instance, keyed by the asset id in the path so
      // concurrent tracks for the same project don't collide.
      const jobKey = parts[2] && /^[\w-]{1,128}$/.test(parts[2]) ? parts[2] : projectId;
      const id = env.AUDIO_JOBS.idFromName(jobKey);
      const room = env.AUDIO_JOBS.get(id);
      return room.fetch(request);
    }

    if (segment !== 'collab' || !projectId) {
      return new Response('not found', { status: 404 });
    }

    if (!/^[\w-]{1,128}$/.test(projectId)) {
      return new Response('invalid projectId', { status: 400 });
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const roomId = env.COLLAB_ROOMS.idFromName(projectId);
    const room = env.COLLAB_ROOMS.get(roomId);
    return room.fetch(request);
  },
};
