/**
 * POST /api/projects/:id/render-video   — start an async MP4 render job
 * GET  /api/projects/:id/render-video?jobId=…  — poll the job status
 *
 * Renders the project's Remotion composition to an MP4 using the dedicated
 * `RemotionRenderer` Cloudflare Container, stores the result in R2, and records it
 * as a project asset (so it appears in the Media panel and is served via /asset/:id).
 *
 * Rendering is SLOW (cold container start + npm install + headless-Chromium render of
 * hundreds of frames) — far longer than a single HTTP request may stay open at the
 * edge (which previously returned a 502 "Bad gateway"). So the work runs in the
 * background via `ctx.waitUntil` and the client polls the GET endpoint until the job
 * reports `done` (with a URL) or `failed` (with an error message).
 *
 * Only the project owner can trigger a render. Job status is kept in the SESSIONS KV.
 *
 * Body (optional): { compositionId?: string, entry?: string, inputProps?: object }
 *   - compositionId defaults to "Main"
 *   - entry defaults to "src/remotion/index.ts"
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';
import { execute, newId, queryOne, queryMany } from '~/lib/db/client';
import { createOrUpdateAssetRecord } from '~/lib/media';

interface RenderJob {
  status: 'rendering' | 'done' | 'failed';
  assetId: string;
  /** The container-side job id used to poll the renderer container. Empty until the
   *  container render has actually been started (it may not start on the first try
   *  if the container is cold-booting). */
  containerJobId: string;
  /** Whether the container render has been kicked off yet. */
  started: boolean;
  url?: string;
  error?: string;
  detail?: string;
  updatedAt: number;
}

function errorText(err: unknown, fallback = 'unknown error'): string {
  if (typeof err === 'string') {
    return err;
  }
  if (err instanceof Error) {
    return err.message || String(err);
  }
  if (err && typeof err === 'object') {
    const anyErr = err as Record<string, unknown>;
    const msg = anyErr.message ?? anyErr.error ?? anyErr.detail ?? anyErr.reason;
    if (typeof msg === 'string' && msg.trim()) {
      return msg;
    }
    try {
      return JSON.stringify(err);
    } catch {
      return fallback;
    }
  }
  return fallback;
}

const JOB_TTL_SECONDS = 60 * 60; // keep job status for an hour
/** A render that never starts after this long is declared failed. */
const START_DEADLINE_MS = 5 * 60 * 1000;

function jobKey(projectId: string, jobId: string): string {
  return `renderjob:${projectId}:${jobId}`;
}
/** KV key holding the project files snapshot for a job (so polls can start the
 *  container render without re-reading the whole project). */
function filesKey(projectId: string, jobId: string): string {
  return `renderfiles:${projectId}:${jobId}`;
}

async function putJob(env: Env, projectId: string, jobId: string, job: RenderJob): Promise<void> {
  await env.SESSIONS.put(jobKey(projectId, jobId), JSON.stringify(job), {
    expirationTtl: JOB_TTL_SECONDS,
  });
}

/**
 * Ask the renderer container to START a background render. Returns the
 * container-side jobId, or null if the container couldn't be reached in time
 * (e.g. still cold-booting) — in which case the caller keeps the job pending and
 * retries on the next poll. A short internal timeout keeps this well under the
 * edge response budget.
 */
async function startContainerRender(
  env: Env,
  projectId: string,
  files: Record<string, string>,
  compositionId: string,
  entry: string,
  inputProps: Record<string, unknown> | null,
): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    const startRes = await env.CONTAINERS.fetch(
      new Request(`https://container/render/${projectId}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files, compositionId, entry, inputProps }),
        signal: controller.signal,
      }),
    ).finally(() => clearTimeout(timer));
    if (!startRes.ok) return null;
    const j = (await startRes.json().catch(() => null)) as { jobId?: string } | null;
    return j?.jobId ?? null;
  } catch {
    return null;
  }
}

async function verifyOwner(env: Env, userId: string, projectId: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    env.DB,
    `SELECT id FROM projects WHERE id = ? AND owner_user_id = ? AND status != 'deleted'`,
    projectId,
    userId,
  );
  return row !== null;
}

async function loadProjectFiles(env: Env, projectId: string): Promise<Record<string, string> | null> {
  const row = await queryOne<{ files_r2_key: string | null; files_json: string | null }>(
    env.DB,
    `SELECT files_r2_key, files_json FROM projects WHERE id = ?`,
    projectId,
  );
  if (!row) return null;

  if (row.files_r2_key) {
    const obj = await env.R2.get(row.files_r2_key);
    if (obj) return obj.json<Record<string, string>>();
  }
  if (row.files_json) {
    try {
      const parsed = JSON.parse(row.files_json);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Save a finished MP4 (streamed from the renderer container) to R2 and register it
 * as a project asset. Runs inside a single short poll request — the render is
 * already complete at this point, so this only moves bytes.
 */
async function persistRender(
  env: Env,
  opts: { projectId: string; userId: string; assetId: string; mp4: ArrayBuffer },
): Promise<string> {
  const { projectId, userId, assetId, mp4 } = opts;
  const storageKey = `projects/${projectId}/renders/${assetId}.mp4`;
  await env.R2.put(storageKey, mp4, {
    httpMetadata: { contentType: 'video/mp4' },
    customMetadata: { projectId, kind: 'remotion-render' },
  });
  await createOrUpdateAssetRecord(env, {
    id: assetId,
    projectId,
    userId,
    source: 'ai_generated',
    assetType: 'video',
    purpose: 'Rendered Remotion video',
    filename: `${assetId}.mp4`,
    originalName: 'render.mp4',
    extension: 'mp4',
    fileSizeBytes: mp4.byteLength,
    mimeType: 'video/mp4',
    url: `/asset/${assetId}`,
    storageKey,
    modelUsed: 'remotion',
    saveStatus: 'saved',
  });
  await execute(env.DB, `UPDATE projects SET updated_at = datetime('now') WHERE id = ?`, projectId).catch(() => {});
  return `/asset/${assetId}`;
}

// ── GET — poll job status ─────────────────────────────────────────────────────
//
// Each poll is a SHORT request. It asks the renderer container for the job status.
// When the container reports the render is finished, this handler fetches the MP4
// from the container (already rendered, so just bytes), saves it to R2, records the
// asset, and reports `done` with the URL. The expensive render itself runs inside
// the container's own process, independent of these requests.

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  let user: { id: string; planTier?: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return Response.json({ error: 'missing_id' }, { status: 400 });

  if (!(await verifyOwner(env, user.id, projectId))) {
    return Response.json({ error: 'not_found' }, { status: 404 });
  }

  const jobId = new URL(request.url).searchParams.get('jobId');
  if (!jobId) return Response.json({ error: 'missing_job_id' }, { status: 400 });

  const raw = await env.SESSIONS.get(jobKey(projectId, jobId));
  if (!raw) {
    return Response.json({ status: 'unknown' });
  }

  const job = JSON.parse(raw) as RenderJob;

  // Terminal states are returned as-is.
  if (job.status === 'done' || job.status === 'failed') {
    return Response.json(job);
  }

  // If the container render hasn't actually started yet (the start call may have
  // timed out during a cold boot), try to start it now from the stored files.
  if (!job.started || !job.containerJobId) {
    // Give up if it's been pending too long.
    if (Date.now() - job.updatedAt > START_DEADLINE_MS) {
      const failed: RenderJob = { ...job, status: 'failed', error: 'render_start_timeout', detail: 'The renderer did not start in time. Please try again.', updatedAt: Date.now() };
      await putJob(env, projectId, jobId, failed);
      await env.SESSIONS.delete(filesKey(projectId, jobId)).catch(() => {});
      return Response.json(failed);
    }
    const filesRaw = await env.SESSIONS.get(filesKey(projectId, jobId));
    if (!filesRaw) {
      // No stored files — can't start. Keep pending; client will retry.
      return Response.json(job);
    }
    const files = JSON.parse(filesRaw) as { files: Record<string, string>; compositionId: string; entry: string; inputProps: Record<string, unknown> | null };
    const containerJobId = await startContainerRender(
      env, projectId, files.files, files.compositionId, files.entry, files.inputProps,
    );
    if (!containerJobId) {
      // Container still warming up — keep pending and let the client poll again.
      return Response.json(job);
    }
    const started: RenderJob = { ...job, started: true, containerJobId };
    await putJob(env, projectId, jobId, started);
    // Once started, free the (large) stored files.
    await env.SESSIONS.delete(filesKey(projectId, jobId)).catch(() => {});
    return Response.json(started);
  }

  // Ask the renderer container where the job stands.
  let statusJson: { status?: string; error?: unknown; progress?: number } | null = null;
  try {
    const statusRes = await env.CONTAINERS.fetch(
      new Request(`https://container/render/${projectId}/status?jobId=${encodeURIComponent(job.containerJobId)}`),
    );
    statusJson = (await statusRes.json().catch(() => null)) as { status?: string; error?: unknown; progress?: number } | null;
  } catch {
    // Container momentarily unreachable — keep the job in `rendering` and let the
    // client poll again.
    return Response.json(job);
  }

  if (!statusJson || statusJson.status === 'rendering' || statusJson.status === 'unknown') {
    return Response.json({ ...job, progress: statusJson?.progress });
  }

  if (statusJson.status === 'failed') {
    const failed: RenderJob = {
      ...job,
      status: 'failed',
      error: 'render_failed',
      detail: errorText(statusJson.error, 'render failed').slice(0, 1500),
      updatedAt: Date.now(),
    };
    await putJob(env, projectId, jobId, failed);
    return Response.json(failed);
  }

  // status === 'done' → fetch the MP4 and persist it.
  try {
    const resultRes = await env.CONTAINERS.fetch(
      new Request(`https://container/render/${projectId}/result?jobId=${encodeURIComponent(job.containerJobId)}`),
    );
    if (!resultRes.ok) {
      const detail = await resultRes.text().catch(() => '');
      const failed: RenderJob = { ...job, status: 'failed', error: 'result_fetch_failed', detail: detail.slice(0, 1500), updatedAt: Date.now() };
      await putJob(env, projectId, jobId, failed);
      return Response.json(failed);
    }
    const mp4 = await resultRes.arrayBuffer();
    if (!mp4 || mp4.byteLength === 0) {
      const failed: RenderJob = { ...job, status: 'failed', error: 'empty_render', updatedAt: Date.now() };
      await putJob(env, projectId, jobId, failed);
      return Response.json(failed);
    }
    const url = await persistRender(env, { projectId, userId: user.id, assetId: job.assetId, mp4 });
    const done: RenderJob = { ...job, status: 'done', url, updatedAt: Date.now() };
    await putJob(env, projectId, jobId, done);
    return Response.json(done);
  } catch (e) {
    const failed: RenderJob = {
      ...job,
      status: 'failed',
      error: 'persist_failed',
      detail: errorText(e, 'persist failed').slice(0, 1500),
      updatedAt: Date.now(),
    };
    await putJob(env, projectId, jobId, failed);
    return Response.json(failed);
  }
}

// ── POST — start a render job ─────────────────────────────────────────────────

/**
 * Remove references to assets that can't be downloaded (save_failed, or pending
 * with no bytes yet) from the Remotion source before rendering. The headless
 * renderer hard-fails the WHOLE export if any <Audio>/<OffthreadVideo>/<Img> src
 * returns 404 (unlike the browser, which tolerates the loading placeholder). So a
 * single failed asset (e.g. an audio track that didn't generate) must not be able to
 * kill the MP4 export — we strip its self-closing media tag so the scene renders
 * without it. Returns the cleaned files plus the count of stripped references.
 */
async function stripUnavailableAssetRefs(
  env: Env,
  projectId: string,
  files: Record<string, string>,
): Promise<{ files: Record<string, string>; stripped: number }> {
  const bad = await queryMany<{ id: string }>(
    env.DB,
    `SELECT id FROM project_assets
     WHERE project_id = ? AND (save_status = 'save_failed' OR (save_status = 'pending' AND (storage_key IS NULL OR storage_key = '')))`,
    projectId,
  ).catch(() => [] as { id: string }[]);

  if (bad.length === 0) {
    return { files, stripped: 0 };
  }

  const badIds = bad.map((b) => b.id);
  const out: Record<string, string> = { ...files };
  let stripped = 0;

  for (const [path, content] of Object.entries(files)) {
    if (typeof content !== 'string' || !/\.(t|j)sx?$/.test(path)) {
      continue;
    }
    let text = content;
    for (const id of badIds) {
      if (!text.includes(id)) continue;
      // Remove any self-closing Remotion/HTML media tag referencing the dead asset.
      const tagRe = new RegExp(
        `<(?:Audio|OffthreadVideo|Video|Img|IFrame|video|audio|img)\\b[^>]*${id}[^>]*/>`,
        'g',
      );
      text = text.replace(tagRe, () => {
        stripped += 1;
        return '';
      });
      // Belt-and-suspenders: blank any remaining quoted URL that still points at it
      // (e.g. a src built from a variable) so no 404 download is attempted.
      const urlRe = new RegExp(`(["'\`])[^"'\`]*${id}[^"'\`]*\\1`, 'g');
      text = text.replace(urlRe, (_m, q: string) => {
        stripped += 1;
        return `${q}${q}`;
      });
    }
    if (text !== content) {
      out[path] = text;
    }
  }

  return { files: out, stripped };
}

/**
 * Guarantees the Remotion entry file actually calls registerRoot() — the CLI
 * renderer fails with "this file does not contain registerRoot" otherwise. LLM
 * output often defines/exports a RemotionRoot but forgets the registration call
 * in the entry (the in-browser <Player> still works, so the preview hides it).
 *
 * Strategy:
 *   1. If any file already calls `registerRoot(`, use that file as the entry.
 *   2. Otherwise, locate the component exported as the root (RemotionRoot/Root)
 *      and synthesize/patch the entry to import it and call registerRoot().
 * Returns possibly-updated files and the entry path to render from.
 */
function ensureRemotionEntry(
  files: Record<string, string>,
  requestedEntry: string,
): { files: Record<string, string>; entry: string; repaired: boolean } {
  const norm = (p: string) => p.replace(/^\/+/, '').replace(/^workspace\/project\//, '');
  const entries = Object.entries(files);

  // 1. Already-valid entry: any file that calls registerRoot(.
  const callsRegister = entries.find(([, c]) => typeof c === 'string' && /registerRoot\s*\(/.test(c));
  if (callsRegister) {
    return { files, entry: norm(callsRegister[0]), repaired: false };
  }

  // 2. Find the root component to register. Prefer an exported RemotionRoot, then
  //    a file under src/remotion named Root, then any "export const RemotionRoot".
  const findRootModule = (): { path: string; exportName: string } | null => {
    for (const [p, c] of entries) {
      if (typeof c !== 'string') continue;
      if (/export\s+(?:const|function)\s+RemotionRoot\b/.test(c) || /export\s*\{[^}]*\bRemotionRoot\b[^}]*\}/.test(c)) {
        return { path: p, exportName: 'RemotionRoot' };
      }
    }
    // Fallback: a Root.tsx that default-exports something.
    for (const [p, c] of entries) {
      if (typeof c !== 'string') continue;
      if (/\/Root\.(t|j)sx?$/.test(p) && /export\s+default/.test(c)) {
        return { path: p, exportName: 'default' };
      }
    }
    return null;
  };

  const root = findRootModule();
  if (!root) {
    // Nothing to register — leave as-is; the render will surface the real error.
    return { files, entry: norm(requestedEntry), repaired: false };
  }

  // Build an import specifier from the canonical entry path to the root module.
  const entryPath = 'src/remotion/index.ts';
  const rootRel =
    './' +
    norm(root.path)
      .replace(/^src\/remotion\//, '')
      .replace(/\.(t|j)sx?$/, '');

  const importLine =
    root.exportName === 'default'
      ? `import RemotionRoot from '${rootRel}';`
      : `import { RemotionRoot } from '${rootRel}';`;

  const entryContent = `${importLine}\nimport { registerRoot } from 'remotion';\nregisterRoot(RemotionRoot);\n`;

  // Write the synthetic entry under both the bare and workspace-prefixed key so it
  // matches however the container reads files.
  const out = { ...files };
  const prefixed = entries.find(([p]) => p.includes('/workspace/project/'));
  const keyPrefix = prefixed ? '/workspace/project/' : '';
  out[`${keyPrefix}${entryPath}`] = entryContent;

  return { files: out, entry: entryPath, repaired: true };
}

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;

  if (request.method.toUpperCase() !== 'POST') {
    return new Response('method not allowed', { status: 405 });
  }

  let user: { id: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return Response.json({ error: 'missing_id' }, { status: 400 });

  if (!(await verifyOwner(env, user.id, projectId))) {
    return Response.json({ error: 'not_found' }, { status: 404 });
  }

  // Rate limit: rendering is heavy, but 5/hour is too restrictive for iterative
  // production workflows and QA. Use plan-aware limits so export remains usable.
  const renderMaxPerHour = (() => {
    const tier = String((user as { planTier?: string }).planTier ?? '').toLowerCase();
    if (tier === 'enterprise' || tier === 'team') return 180;
    if (tier === 'pro' || tier === 'creator') return 60;
    return 20; // free/default
  })();
  try {
    await rateLimit(
      env.SESSIONS,
      'render_video',
      user.id,
      { max: renderMaxPerHour, windowSecs: 3600 },
      context.requestId ?? nanoid(12),
    );
  } catch (r) {
    return r as Response;
  }

  const body = await request
    .json<{ compositionId?: string; entry?: string; inputProps?: Record<string, unknown> }>()
    .catch(() => ({} as { compositionId?: string; entry?: string; inputProps?: Record<string, unknown> }));

  const files = await loadProjectFiles(env, projectId);
  if (!files || Object.keys(files).length === 0) {
    return Response.json({ error: 'no_project_files', message: 'Build the project before exporting a video.' }, { status: 422 });
  }

  // Strip any references to unavailable assets (save_failed / pending-no-bytes) so a
  // single dead asset URL can't 404 and fail the entire render.
  const { files: cleanFiles, stripped } = await stripUnavailableAssetRefs(env, projectId, files);
  if (stripped > 0) {
    console.log(`[render-video] stripped ${stripped} unavailable asset reference(s) for ${projectId}`);
  }

  const compositionId = body.compositionId ?? 'Main';
  const requestedEntry = body.entry ?? 'src/remotion/index.ts';
  const inputProps = body.inputProps ?? null;

  // Guarantee the Remotion entry calls registerRoot() — otherwise the CLI renderer
  // fails with "this file does not contain registerRoot" even though the in-browser
  // Player preview works fine.
  const { files: renderFiles, entry, repaired } = ensureRemotionEntry(cleanFiles, requestedEntry);
  if (repaired) {
    console.log(`[render-video] repaired Remotion entry (registerRoot) for ${projectId} → ${entry}`);
  }

  const assetId = newId('ast');
  const jobId = nanoid(16);

  // Try to start the container render now (fast path when the container is warm).
  // If the container is cold-booting and doesn't answer within the short timeout,
  // we DON'T fail — we stash the files and let the first poll start it. This keeps
  // the POST well under the edge response budget and avoids 502/524s.
  const containerJobId = await startContainerRender(env, projectId, renderFiles, compositionId, entry, inputProps);

  if (!containerJobId) {
    // Stash files so a later poll can start the render once the container is warm.
    await env.SESSIONS.put(
      filesKey(projectId, jobId),
      JSON.stringify({ files: renderFiles, compositionId, entry, inputProps }),
      { expirationTtl: JOB_TTL_SECONDS },
    );
  }

  await putJob(env, projectId, jobId, {
    status: 'rendering',
    assetId,
    containerJobId: containerJobId ?? '',
    started: !!containerJobId,
    updatedAt: Date.now(),
  });

  return Response.json({ ok: true, jobId, assetId, status: 'rendering' });
}


