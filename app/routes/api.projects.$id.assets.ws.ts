import { type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { hasProjectAccess, listProjectAssets, processPendingVideoJobs } from '~/lib/media';
import { registerProjectMediaSocket } from '~/lib/media-events';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.id;

  if (!projectId) {
    return new Response('missing project id', { status: 400 });
  }

  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('Expected WebSocket upgrade', { status: 426 });
  }

  let user;

  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const allowed = await hasProjectAccess(env, projectId, user.id, user.role);

  if (!allowed) {
    return new Response('not found', { status: 404 });
  }

  const pair = new WebSocketPair();
  const client = pair[0] as WebSocket;
  const server = pair[1] as WebSocket & { accept: () => void };

  server.accept();

  const unregister = registerProjectMediaSocket(projectId, server);

  let disposed = false;
  let interval: ReturnType<typeof setInterval> | null = null;
  let known = new Map<string, string>();

  const signatureFor = (asset: Awaited<ReturnType<typeof listProjectAssets>>[number]) =>
    [
      asset.updated_at,
      asset.save_status,
      asset.url,
      asset.storage_key,
      asset.assigned_role ?? '',
      asset.assigned_instruction ?? '',
      asset.ai_analysis_updated_at ?? '',
    ].join('|');

  const pollAndBroadcast = async () => {
    if (disposed) {
      return;
    }

    // Keep pending OpenRouter video jobs moving while the panel is active.
    await processPendingVideoJobs(env, projectId).catch(() => undefined);

    const assets = await listProjectAssets(env, projectId).catch(() => []);
    const nextKnown = new Map<string, string>();

    for (const asset of assets) {
      const signature = signatureFor(asset);
      const prev = known.get(asset.id);

      nextKnown.set(asset.id, signature);

      if (!prev) {
        server.send(JSON.stringify({ event: 'asset_created', projectId, ts: Date.now(), asset }));
        continue;
      }

      if (prev !== signature) {
        server.send(JSON.stringify({ event: 'asset_updated', projectId, ts: Date.now(), asset }));
      }
    }

    for (const id of known.keys()) {
      if (!nextKnown.has(id)) {
        server.send(JSON.stringify({ event: 'asset_deleted', projectId, ts: Date.now(), assetId: id }));
      }
    }

    known = nextKnown;
  };

  const cleanup = () => {
    if (disposed) {
      return;
    }

    disposed = true;
    unregister();

    if (interval) {
      clearInterval(interval);
      interval = null;
    }
  };

  const seed = await listProjectAssets(env, projectId).catch(() => []);
  known = new Map(seed.map((asset) => [asset.id, signatureFor(asset)]));

  interval = setInterval(() => {
    void pollAndBroadcast();
  }, 2000);

  server.addEventListener('close', () => cleanup());
  server.addEventListener('error', () => cleanup());
  server.addEventListener('message', (event) => {
    if (typeof event.data === 'string' && event.data.trim().toLowerCase() === 'ping') {
      server.send('pong');
    }
  });

  server.send(
    JSON.stringify({
      event: 'connected',
      projectId,
      ts: Date.now(),
    }),
  );

  return new Response(null, { status: 101, webSocket: client } as ResponseInit & { webSocket: WebSocket });
}
