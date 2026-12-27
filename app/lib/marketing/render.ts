/**
 * Marketing video render driver.
 *
 * Thin wrapper over the RemotionRenderer container (reached via the CONTAINERS
 * service binding) used to render a generated marketing promo to MP4. The render
 * is async and can take minutes, so this exposes start / status / fetch as three
 * short calls that the MarketingJobRoom Durable Object drives across alarm ticks.
 */

const START_TIMEOUT_MS = 20_000;
const STATUS_TIMEOUT_MS = 15_000;
const RESULT_TIMEOUT_MS = 60_000;

export type RenderStatus = 'rendering' | 'done' | 'failed' | 'unknown';

interface ContainersBinding {
  fetch: (input: RequestInfo, init?: RequestInit) => Promise<Response>;
}

function containers(env: Env): ContainersBinding | null {
  const c = (env as unknown as { CONTAINERS?: ContainersBinding }).CONTAINERS;
  return c?.fetch ? c : null;
}

/**
 * Start a background render in the container. Returns the container-side job id,
 * or null when the container could not be reached in time (e.g. cold boot) — the
 * caller should retry on the next tick.
 */
export async function startMarketingRender(
  env: Env,
  projectId: string,
  files: Record<string, string>,
  compositionId: string,
  entry: string,

  /** 'still' renders a single PNG (poster); 'video' (default) renders an MP4. */
  kind: 'video' | 'still' = 'video',
): Promise<string | null> {
  const c = containers(env);

  if (!c) {
    return null;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), START_TIMEOUT_MS);
    const res = await c
      .fetch(
        new Request(`https://container/render/${projectId}/render`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ files, compositionId, entry, inputProps: {}, kind }),
          signal: controller.signal,
        }),
      )
      .finally(() => clearTimeout(timer));

    if (!res.ok) {
      return null;
    }

    const data = (await res.json().catch(() => null)) as { jobId?: string } | null;

    return data?.jobId ?? null;
  } catch {
    return null;
  }
}

/** Poll the container for a render job's status. */
export async function pollMarketingRender(
  env: Env,
  projectId: string,
  containerJobId: string,
): Promise<{ status: RenderStatus; error?: string; progress?: number }> {
  const c = containers(env);

  if (!c) {
    return { status: 'unknown' };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), STATUS_TIMEOUT_MS);
    const res = await c
      .fetch(
        new Request(`https://container/render/${projectId}/status?jobId=${encodeURIComponent(containerJobId)}`, {
          signal: controller.signal,
        }),
      )
      .finally(() => clearTimeout(timer));

    const data = (await res.json().catch(() => null)) as { status?: string; error?: unknown; progress?: number } | null;

    if (!data || !data.status) {
      return { status: 'unknown' };
    }

    const status = data.status as RenderStatus;

    return {
      status,
      error: typeof data.error === 'string' ? data.error : data.error ? JSON.stringify(data.error) : undefined,
      progress: typeof data.progress === 'number' ? data.progress : undefined,
    };
  } catch {
    return { status: 'unknown' };
  }
}

/** Fetch the finished MP4 bytes for a completed render job. */
export async function fetchMarketingRenderResult(
  env: Env,
  projectId: string,
  containerJobId: string,
): Promise<ArrayBuffer | null> {
  const c = containers(env);

  if (!c) {
    return null;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RESULT_TIMEOUT_MS);
    const res = await c
      .fetch(
        new Request(`https://container/render/${projectId}/result?jobId=${encodeURIComponent(containerJobId)}`, {
          signal: controller.signal,
        }),
      )
      .finally(() => clearTimeout(timer));

    if (!res.ok) {
      return null;
    }

    const buf = await res.arrayBuffer();

    return buf && buf.byteLength > 0 ? buf : null;
  } catch {
    return null;
  }
}
