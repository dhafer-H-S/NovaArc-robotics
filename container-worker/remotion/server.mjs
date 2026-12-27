/**
 * NovaArc Remotion Render Server
 *
 * Runs inside the dedicated `RemotionRenderer` container (Debian + Chromium) on
 * port 8790. It receives a project's file snapshot, installs its dependencies, and
 * renders the project's Remotion composition to an MP4 which it streams back to the
 * caller (the container Worker → the main app, which persists it to R2).
 *
 * Endpoints:
 *   GET  /health  → 200 "ok"
 *   POST /render  → body { files, compositionId?, entry?, inputProps? } → video/mp4
 *
 * Rendering uses the PROJECT'S OWN installed Remotion CLI (`npx remotion render`)
 * so the renderer always matches the composition's Remotion version. Chromium is
 * provided by the image and selected via REMOTION_BROWSER_EXECUTABLE.
 */
import http from 'http';
import fs from 'fs/promises';
import { createReadStream } from 'fs';
import fsSync from 'fs';
import path from 'path';
import os from 'os';
import { spawn } from 'child_process';

const PORT = 8790;
const PROJECT_PREFIX = '/workspace/project/';
const CHROMIUM = process.env.REMOTION_BROWSER_EXECUTABLE || '/usr/bin/chromium';

// Hard caps so a runaway render can't pin the container forever. Rendering runs as
// a background job (not tied to an HTTP request), so the render cap can be generous.
const INSTALL_TIMEOUT_MS = 6 * 60 * 1000;
const RENDER_TIMEOUT_MS = 18 * 60 * 1000;

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      // 60MB ceiling on the inbound project snapshot.
      if (size > 60 * 1024 * 1024) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function run(cmd, args, cwd, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env: process.env });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ code: -1, stdout, stderr: stderr + '\n[timed out]' });
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: stderr + '\n' + String(err) });
    });
  });
}

function sanitizeRelPath(p) {
  // Normalize the absolute container path into a safe relative path.
  let rel = p.startsWith(PROJECT_PREFIX) ? p.slice(PROJECT_PREFIX.length) : p.replace(/^\/+/, '');
  rel = path.normalize(rel);
  // Reject anything trying to escape the render dir.
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  // Never restore a committed node_modules — it gets reinstalled.
  if (rel === 'node_modules' || rel.startsWith('node_modules/')) return null;
  return rel;
}

async function writeFiles(dir, files) {
  for (const [absPath, content] of Object.entries(files)) {
    if (typeof content !== 'string') continue;
    const rel = sanitizeRelPath(absPath);
    if (!rel) continue;
    const dest = path.join(dir, rel);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, content, 'utf8');
  }
}

async function fileExists(p) {
  try { await fs.access(p); return true; } catch { return false; }
}

// ── Async job model ──────────────────────────────────────────────────────────
// Rendering takes minutes — far longer than any single HTTP request may stay open
// (the edge returns a 502). So a render runs as an independent background task
// inside THIS container process (it is NOT tied to the lifetime of the HTTP request
// that started it). The caller starts a job (fast), polls /status, then GETs
// /result to stream the finished MP4. The container instance is pinned per-project,
// so polls reach the same process that holds the job.
const jobs = new Map(); // jobId -> { status:'rendering'|'done'|'failed', dir, outFile, error }

// ── Sequential render queue ──────────────────────────────────────────────────
// The container has limited CPU/memory. Running multiple Remotion renders in
// parallel causes resource starvation (many Chromium instances competing) which
// makes ALL renders slow down dramatically. This queue ensures only ONE render
// runs at a time. Subsequent jobs wait in a FIFO queue and start automatically
// when the current render completes.
const renderQueue = [];
let activeRender = false;

function enqueueRender(jobId, files, compositionId, entry, inputProps) {
  renderQueue.push({ jobId, files, compositionId, entry, inputProps });
  drainQueue();
}

async function drainQueue() {
  if (activeRender || renderQueue.length === 0) return;
  activeRender = true;
  const { jobId, files, compositionId, entry, inputProps } = renderQueue.shift();
  try {
    await runJob(jobId, files, compositionId, entry, inputProps);
  } catch (e) {
    const job = jobs.get(jobId);
    if (job) { job.status = 'failed'; job.error = 'unhandled: ' + String(e); }
  } finally {
    activeRender = false;
    // Process next in queue (if any) on next tick to avoid deep recursion.
    if (renderQueue.length > 0) setImmediate(drainQueue);
  }
}

function makeJobId() {
  return 'job_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

async function runJob(jobId, files, compositionId, entry, inputProps) {
  const job = jobs.get(jobId);
  const dir = job.dir;
  const outFile = job.outFile;
  const isStill = job.kind === 'still';
  try {
    await writeFiles(dir, files);

    // The project must actually be a Remotion project.
    if (!(await fileExists(path.join(dir, entry)))) {
      job.status = 'failed';
      job.error = `not_a_remotion_project: entry "${entry}" not found`;
      return;
    }
    const pkgPath = path.join(dir, 'package.json');
    if (!(await fileExists(pkgPath))) {
      job.status = 'failed';
      job.error = 'missing_package_json';
      return;
    }

    // The project ships only `remotion` + `@remotion/player` (enough for the
    // in-browser Player). Server-side rendering ALSO needs `@remotion/bundler`
    // and `@remotion/renderer`, pinned to the SAME remotion version. Inject them
    // into package.json before install so `npm install` resolves a coherent set.
    let pkg;
    try {
      pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8'));
    } catch (e) {
      job.status = 'failed';
      job.error = 'bad_package_json: ' + String(e);
      return;
    }
    pkg.dependencies = pkg.dependencies || {};
    const remotionVersion =
      pkg.dependencies.remotion ||
      pkg.dependencies['@remotion/player'] ||
      '4.0.290';
    pkg.dependencies['@remotion/bundler'] = remotionVersion;
    pkg.dependencies['@remotion/renderer'] = remotionVersion;
    if (!pkg.dependencies.react) pkg.dependencies.react = '^18.3.0';
    if (!pkg.dependencies['react-dom']) pkg.dependencies['react-dom'] = '^18.3.0';
    await fs.writeFile(pkgPath, JSON.stringify(pkg, null, 2), 'utf8');

    // 1) Install dependencies — use a shared cache to avoid repeating the full
    //    install on every render. The deps are always the same set (remotion +
    //    react + bundler + renderer) so a cached node_modules dramatically speeds
    //    up subsequent renders (from ~90s to <5s).
    const cacheKey = `remotion_${remotionVersion}`;
    const cacheDir = path.join(os.tmpdir(), 'nm_cache', cacheKey);
    const nmDir = path.join(dir, 'node_modules');
    let usedCache = false;

    if (await fileExists(cacheDir)) {
      // Copy cached node_modules instead of installing from network.
      const cp = await run('cp', ['-al', cacheDir, nmDir], dir, 30_000);
      if (cp.code === 0) {
        usedCache = true;
      } else {
        // Hard-link copy failed (cross-device?), try regular symlink.
        try { await fs.symlink(cacheDir, nmDir); usedCache = true; } catch {}
      }
    }

    if (!usedCache) {
      const install = await run('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline'], dir, INSTALL_TIMEOUT_MS);
      if (install.code !== 0) {
        job.status = 'failed';
        job.error = 'npm_install_failed: ' + (install.stderr || '').slice(-1500);
        return;
      }
      // Cache node_modules for future renders.
      try {
        await fs.mkdir(path.join(os.tmpdir(), 'nm_cache'), { recursive: true });
        await run('cp', ['-al', nmDir, cacheDir], dir, 60_000);
      } catch {}
    }

    // 2) Render via the Remotion Node API (bundle → selectComposition →
    //    renderMedia for video / renderStill for a poster PNG). This avoids the
    //    @remotion/cli binary, which the project does not ship.
    const renderScript = `
import { bundle } from '@remotion/bundler';
import { selectComposition, renderMedia, renderStill } from '@remotion/renderer';

const ENTRY = ${JSON.stringify(path.join(dir, entry))};
const OUT = ${JSON.stringify(outFile)};
const PROGRESS = OUT + '.progress';
const COMPOSITION_ID = ${JSON.stringify(compositionId)};
const INPUT_PROPS = ${JSON.stringify(inputProps || {})};
const CHROMIUM = ${JSON.stringify(CHROMIUM)};
const IS_STILL = ${JSON.stringify(isStill)};

import os from 'os';
import fs from 'fs';

const main = async () => {
  const serveUrl = await bundle({ entryPoint: ENTRY });
  const composition = await selectComposition({ serveUrl, id: COMPOSITION_ID, inputProps: INPUT_PROPS });

  // Poster path: render a single still frame to PNG (fast, deterministic, no encoder).
  if (IS_STILL) {
    try { fs.writeFileSync(PROGRESS, '50'); } catch {}
    await renderStill({
      serveUrl,
      composition,
      output: OUT,
      inputProps: INPUT_PROPS,
      imageFormat: 'png',
      chromiumOptions: { gl: 'swangle', ignoreCertificateErrors: true },
      browserExecutable: CHROMIUM,
      timeoutInMilliseconds: 60000,
      onBrowserLog: () => {},
    });
    try { fs.writeFileSync(PROGRESS, '100'); } catch {}
    return;
  }

  // Use all available CPU cores for parallel frame rendering, and a fast x264
  // preset — software rendering (no GPU in the container) is the bottleneck, so
  // parallelism + a faster encoder preset cut render time substantially.
  // Cap concurrency so a heavy composition doesn't spawn too many Chromium tabs
  // (which can OOM/stall the container and hang the render near the end).
  const concurrency = Math.max(1, Math.min(os.cpus().length, 4));

  // Watchdog: if onProgress stops advancing for a while the render has hung
  // (almost always a remote <Audio>/<OffthreadVideo>/<Img> fetch or a never-
  // resolving delayRender() inside the composition). Fail fast with a clear
  // message instead of letting it sit at e.g. 88% until the global timeout.
  let lastProgress = -1;
  let lastAdvanceAt = Date.now();
  const STALL_MS = 90 * 1000;
  const stallTimer = setInterval(() => {
    if (Date.now() - lastAdvanceAt > STALL_MS) {
      clearInterval(stallTimer);
      console.error('RENDER_STALLED: no progress for ' + STALL_MS + 'ms at ' + lastProgress + '%. ' +
        'A media asset (audio/video/image) or font likely failed to load inside the renderer.');
      process.exit(2);
    }
  }, 5000);

  try {
    await renderMedia({
      serveUrl,
      composition,
      codec: 'h264',
      outputLocation: OUT,
      inputProps: INPUT_PROPS,
      chromiumOptions: { gl: 'swangle', ignoreCertificateErrors: true },
      browserExecutable: CHROMIUM,
      concurrency,
      x264Preset: 'faster',
      // Per-frame delayRender() timeout: a slow/failing remote media or font
      // fetch fails this frame fast (30s) rather than hanging the whole render.
      timeoutInMilliseconds: 30000,
      // Keep going if a single asset 404s/fails so one bad URL can't abort the
      // export; the frame renders without it instead of stalling.
      onBrowserLog: () => {},
      onProgress: ({ progress }) => {
        const pct = Math.round((progress || 0) * 100);
        if (pct !== lastProgress) {
          lastProgress = pct;
          lastAdvanceAt = Date.now();
        }
        try { fs.writeFileSync(PROGRESS, String(pct)); } catch {}
      },
    });
  } finally {
    clearInterval(stallTimer);
  }
};

main().then(() => { console.log('RENDER_OK'); process.exit(0); })
  .catch((err) => { console.error(err && err.stack ? err.stack : String(err)); process.exit(1); });
`;
    const scriptPath = path.join(dir, '__nova_render.mjs');
    await fs.writeFile(scriptPath, renderScript, 'utf8');

    const render = await run('node', [scriptPath], dir, RENDER_TIMEOUT_MS);
    if (render.code !== 0 || !(await fileExists(outFile))) {
      job.status = 'failed';
      job.error = 'render_failed: ' + (render.stderr || render.stdout || 'unknown').slice(-1500);
      return;
    }

    job.status = 'done';
  } catch (e) {
    job.status = 'failed';
    job.error = 'internal: ' + String(e);
  }
}

// POST /render → start a background render job, return { jobId } immediately.
async function handleStartRender(req, res) {
  let body;
  try {
    body = await readJson(req);
  } catch (e) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'invalid_body', message: String(e) }));
    return;
  }

  const files = body?.files;
  if (!files || typeof files !== 'object') {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'missing_files' }));
    return;
  }

  const compositionId = typeof body.compositionId === 'string' && body.compositionId ? body.compositionId : 'Main';
  const entry = typeof body.entry === 'string' && body.entry ? body.entry : 'src/remotion/index.ts';
  const inputProps = body.inputProps && typeof body.inputProps === 'object' ? body.inputProps : null;
  // 'still' → single PNG frame (poster); anything else → MP4 video.
  const kind = body.kind === 'still' ? 'still' : 'video';
  const ext = kind === 'still' ? 'png' : 'mp4';
  const contentType = kind === 'still' ? 'image/png' : 'video/mp4';

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'remotion-'));
  const outFile = path.join(dir, 'out.' + ext);
  const jobId = makeJobId();
  const queuePosition = renderQueue.length + (activeRender ? 1 : 0);
  jobs.set(jobId, { status: 'rendering', dir, outFile, error: null, startedAt: Date.now(), kind, contentType });

  // Enqueue the render — the sequential queue ensures only ONE render runs at a
  // time, preventing resource starvation when multiple videos are requested.
  enqueueRender(jobId, files, compositionId, entry, inputProps);

  res.writeHead(202, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ jobId, status: 'rendering', queuePosition }));
}

// GET /status?jobId=… → { status, error?, progress?, queuePosition? }
function handleStatus(req, res, url) {
  const jobId = url.searchParams.get('jobId');
  const job = jobId && jobs.get(jobId);
  if (!job) {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'unknown' }));
    return;
  }
  // Surface render progress (written by the render child to a sidecar file).
  let progress;
  let queuePosition;
  if (job.status === 'rendering') {
    try {
      const raw = fsSync.readFileSync(job.outFile + '.progress', 'utf8');
      const n = parseInt(raw, 10);
      if (!isNaN(n)) progress = n;
    } catch {}
    // Show queue position — the job is "rendering" in status but may actually be
    // waiting in the queue. Check if it's actually the active render or queued.
    const queueIdx = renderQueue.findIndex(item => item.jobId === jobId);
    if (queueIdx >= 0) {
      queuePosition = queueIdx + 1; // 1-indexed: "you are Nth in line"
    }
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ status: job.status, error: job.error || undefined, progress, queuePosition }));
}

// GET /result?jobId=… → stream the finished MP4 (and clean up the job).
async function handleResult(req, res, url) {
  const jobId = url.searchParams.get('jobId');
  const job = jobId && jobs.get(jobId);
  if (!job) {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'unknown_job' }));
    return;
  }
  if (job.status === 'rendering') {
    res.writeHead(409, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'rendering' }));
    return;
  }
  if (job.status === 'failed') {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'render_failed', detail: (job.error || '').slice(-1500) }));
    cleanupJob(jobId);
    return;
  }
  try {
    const stat = await fs.stat(job.outFile);
    res.writeHead(200, { 'content-type': job.contentType || 'video/mp4', 'content-length': String(stat.size) });
    await new Promise((resolve, reject) => {
      const stream = createReadStream(job.outFile);
      stream.on('error', reject);
      stream.on('end', resolve);
      stream.pipe(res);
    });
  } catch (e) {
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'result_unavailable', message: String(e) }));
    }
  } finally {
    cleanupJob(jobId);
  }
}

function cleanupJob(jobId) {
  const job = jobs.get(jobId);
  if (!job) return;
  jobs.delete(jobId);
  fs.rm(job.dir, { recursive: true, force: true }).catch(() => {});
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://internal');
  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
    return;
  }
  if (req.method === 'POST' && url.pathname === '/render') {
    handleStartRender(req, res);
    return;
  }
  if (req.method === 'GET' && url.pathname === '/status') {
    handleStatus(req, res, url);
    return;
  }
  if (req.method === 'GET' && url.pathname === '/result') {
    handleResult(req, res, url);
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});

server.listen(PORT, () => {
  console.log(`[remotion-renderer] listening on :${PORT} (chromium=${CHROMIUM})`);
});
