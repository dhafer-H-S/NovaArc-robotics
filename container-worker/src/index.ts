import { Container, getContainer, switchPort } from '@cloudflare/containers';
import { CollabRoom } from './collab-room';

export { CollabRoom };

export class DevContainer extends Container {
  /**
   * The container agent listens on 8787.
   * fetch() and containerFetch() without an explicit port will use this.
   */
  defaultPort = 8787;

  /**
   * Sleep the container after 2 hours of inactivity.
   * The Durable Object persists; on next request the container cold-starts again.
   */
  sleepAfter = '2h';

  /**
   * The container needs internet access for npm install.
   */
  enableInternet = true;

  override onStart() {
    console.log('[DevContainer] container started');
  }

  override onStop({ exitCode, reason }: { exitCode?: number; reason: string }) {
    console.log('[DevContainer] container stopped', { exitCode, reason });
  }

  override onError(error: unknown) {
    console.error('[DevContainer] container error:', error);
    throw error;
  }
}

/**
 * Dedicated container that renders a project's Remotion composition to MP4.
 * Uses a Debian + Chromium image (Dockerfile.remotion) because Remotion's renderer
 * needs glibc + a real browser. The render server listens on 8790.
 */
export class RemotionRenderer extends Container {
  defaultPort = 8790;

  /** Renders can be long; keep the instance warm a bit then let it sleep. */
  sleepAfter = '20m';

  /** Needs the internet to `npm install` the project's dependencies. */
  enableInternet = true;

  override onStart() {
    console.log('[RemotionRenderer] container started');
  }

  override onStop({ exitCode, reason }: { exitCode?: number; reason: string }) {
    console.log('[RemotionRenderer] container stopped', { exitCode, reason });
  }

  override onError(error: unknown) {
    console.error('[RemotionRenderer] container error:', error);
    throw error;
  }
}

export interface Env {
  DEV_CONTAINER: DurableObjectNamespace<DevContainer>;
  RENDER_CONTAINER: DurableObjectNamespace<RemotionRenderer>;
  COLLAB_ROOMS: DurableObjectNamespace<CollabRoom>;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    // pathname pattern: /<segment>/<projectId>/...
    const parts = url.pathname.split('/').filter(Boolean);
    const [segment, projectId] = parts;

    // GET /health → 200 JSON health check (for deployment probes and monitoring)
    if (segment === 'health' && !projectId && request.method === 'GET') {
      return Response.json({ ok: true, service: 'nova-arc-containers', ts: Date.now() });
    }

    if (!projectId) {
      return new Response(JSON.stringify({ error: 'missing projectId' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Validate projectId format (alphanumeric + _ - only)
    if (!/^[\w-]{1,128}$/.test(projectId)) {
      return new Response(JSON.stringify({ error: 'invalid projectId' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // /collab/<projectId> → route to CollabRoom Durable Object (WebSocket)
    if (segment === 'collab') {
      const roomId = env.COLLAB_ROOMS.idFromName(projectId);
      const room = env.COLLAB_ROOMS.get(roomId);
      return room.fetch(request);
    }

    // /render/<projectId> → route to the Remotion renderer container (port 8790)
    if (segment === 'render') {
      const renderer = getContainer(env.RENDER_CONTAINER, projectId);
      const renderPath = '/' + parts.slice(2).join('/') + url.search;
      const renderRequest = new Request(
        new URL(renderPath || '/render', 'https://render.internal').toString(),
        request,
      );
      return renderer.fetch(renderRequest);
    }

    const container = getContainer(env.DEV_CONTAINER, projectId);

    // /preview/<projectId>/... → strip prefix and proxy to dev server on port 3000
    if (segment === 'preview') {
      // Strip /preview/<projectId> so Vite sees / or the actual sub-path
      const devPath = '/' + parts.slice(2).join('/') + url.search;
      const devRequest = new Request(new URL(devPath, 'https://dev.internal').toString(), request);
      return container.fetch(switchPort(devRequest, 3000));
    }

    // /container/<projectId>/... → strip the prefix and proxy to agent on port 8787
    if (segment === 'container') {
      // Strip /container/<projectId> so the agent sees /exec, /status, /terminal, etc.
      const agentPath = '/' + parts.slice(2).join('/') + url.search;
      const agentRequest = new Request(new URL(agentPath, 'https://agent.internal').toString(), request);
      return container.fetch(agentRequest);
    }

    return new Response('not found', { status: 404 });
  },
};
