export type ProjectMediaEvent =
  | { event: 'connected'; projectId: string; ts: number }
  | { event: 'asset_created'; projectId: string; ts: number; asset: unknown }
  | { event: 'asset_updated'; projectId: string; ts: number; asset: unknown }
  | { event: 'asset_deleted'; projectId: string; ts: number; assetId: string };

type ProjectMediaEventPayload =
  | { event: 'connected' }
  | { event: 'asset_created'; asset: unknown }
  | { event: 'asset_updated'; asset: unknown }
  | { event: 'asset_deleted'; assetId: string };

const projectSockets = new Map<string, Set<WebSocket>>();

function removeSocket(projectId: string, socket: WebSocket) {
  const sockets = projectSockets.get(projectId);

  if (!sockets) {
    return;
  }

  sockets.delete(socket);

  if (sockets.size === 0) {
    projectSockets.delete(projectId);
  }
}

export function registerProjectMediaSocket(projectId: string, socket: WebSocket): () => void {
  const sockets = projectSockets.get(projectId) ?? new Set<WebSocket>();
  sockets.add(socket);
  projectSockets.set(projectId, sockets);

  return () => removeSocket(projectId, socket);
}

export function emitProjectMediaEvent(projectId: string, payload: ProjectMediaEventPayload): void {
  const sockets = projectSockets.get(projectId);

  if (!sockets || sockets.size === 0) {
    return;
  }

  const message = JSON.stringify({
    ...payload,
    projectId,
    ts: Date.now(),
  });

  for (const socket of sockets) {
    try {
      socket.send(message);
    } catch {
      removeSocket(projectId, socket);
    }
  }
}
