/**
 * CollabRoom — Durable Object for Yjs collaborative editing.
 *
 * Implements the y-websocket server protocol:
 *   Message type 0 = sync (step 1 / step 2 / update)
 *   Message type 1 = awareness
 *
 * Each project gets its own CollabRoom DO (keyed by projectId).
 * State is persisted in DO SQLite storage between connections.
 */
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';

// y-websocket message type constants
const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;

export interface CollabEnv {
  COLLAB_ROOMS: DurableObjectNamespace<CollabRoom>;
}

export class CollabRoom implements DurableObject {
  private state: DurableObjectState;
  private doc: Y.Doc;
  private awareness: awarenessProtocol.Awareness;

  constructor(state: DurableObjectState) {
    this.state = state;
    this.doc = new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    // Suppress local awareness (server has no cursor)
    this.awareness.setLocalState(null);

    // Restore persisted document state
    this.state.blockConcurrencyWhile(async () => {
      const stored = await this.state.storage.get<ArrayBuffer>('yjsDoc');
      if (stored) {
        try {
          Y.applyUpdate(this.doc, new Uint8Array(stored));
        } catch { /* corrupt state — start fresh */ }
      }
    });

    // Persist document after each update (debounced via DO's single-threaded guarantee)
    this.doc.on('update', () => {
      const snapshot = Y.encodeStateAsUpdate(this.doc);
      // Store as ArrayBuffer (DO storage serializes typed arrays)
      this.state.storage.put('yjsDoc', snapshot.buffer);
    });

    // When awareness changes, broadcast to all connected peers
    this.awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }) => {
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
    });
  }

  async fetch(request: Request): Promise<Response> {
    const upgrade = request.headers.get('Upgrade');
    if (upgrade?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const { 0: client, 1: server } = new WebSocketPair();
    // Use Hibernatable WebSockets so the DO can sleep between messages
    this.state.acceptWebSocket(server);

    // Send SyncStep1 so the client knows what we have
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(encoder, this.doc);
    server.send(encoding.toUint8Array(encoder));

    // Send current awareness states
    const awarenessStates = this.awareness.getStates();
    if (awarenessStates.size > 0) {
      const awarenessEncoder = encoding.createEncoder();
      encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        awarenessEncoder,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, Array.from(awarenessStates.keys())),
      );
      server.send(encoding.toUint8Array(awarenessEncoder));
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string) {
    if (typeof message === 'string') return; // ignore text frames

    try {
      const data = new Uint8Array(message as ArrayBuffer);
      const decoder = decoding.createDecoder(data);
      const messageType = decoding.readVarUint(decoder);

      if (messageType === MESSAGE_SYNC) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        const syncMessageType = syncProtocol.readSyncMessage(decoder, encoder, this.doc, null);

        // If we produced output (e.g. SyncStep2 or update ack), send it back to this client
        if (encoding.length(encoder) > 1) {
          ws.send(encoding.toUint8Array(encoder));
        }

        // If the sync message was a doc update (type 2), broadcast to other peers
        if (syncMessageType === 2 /* messageUpdate */) {
          this.broadcastDocUpdate(ws);
        }
      } else if (messageType === MESSAGE_AWARENESS) {
        const update = decoding.readVarUint8Array(decoder);
        awarenessProtocol.applyAwarenessUpdate(this.awareness, update, ws);
        // Re-broadcast to all peers (including sender, so they get confirmed state)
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
    // Remove this client's awareness on disconnect
    const tags = ws.serializeAttachment() as { clientId?: number } | null;
    if (tags?.clientId !== undefined) {
      awarenessProtocol.removeAwarenessStates(this.awareness, [tags.clientId], 'disconnect');
    }
  }

  async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws);
  }

  /** Broadcast the current doc state as an update to all peers except the sender */
  private broadcastDocUpdate(sender: WebSocket) {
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
