/**
 * Nova Arc Container Agent
 * Runs inside the container on port 8787.
 * Provides file write/read, command execution, file listing,
 * port status checks, and WebSocket shell for the terminal.
 */

import http from 'http';
import net from 'net';
import fs from 'fs/promises';
import path from 'path';
import { spawn } from 'child_process';
import { WebSocketServer, WebSocket } from 'ws';

const PROJECT_DIR = '/workspace/project';
const AGENT_PORT = 8787;

// ── helpers ──────────────────────────────────────────────────────────────────

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function ensureDir(filePath) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}

async function walkDir(dir) {
  const result = {};
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return result;
  }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === '.next') continue;
    const rel = path.relative(PROJECT_DIR, path.join(dir, e.name));
    if (e.isDirectory()) {
      result['/' + rel + '/'] = 'folder';
      const sub = await walkDir(path.join(dir, e.name));
      Object.assign(result, sub);
    } else {
      result['/' + rel] = 'file';
    }
  }
  return result;
}

function probeTcp(port) {
  return new Promise((resolve) => {
    const client = new net.Socket();
    client.setTimeout(600);
    client.once('connect', () => { client.destroy(); resolve(true); });
    client.once('timeout', () => { client.destroy(); resolve(false); });
    client.once('error', () => { client.destroy(); resolve(false); });
    client.connect(port, '127.0.0.1');
  });
}

/**
 * Patch vite.config.{js,ts,mjs,mts,cjs} in `workdir` to include
 * `allowedHosts: true` in the server config.  Vite 6 validates the
 * Host header and rejects requests from unknown hosts (including the
 * container proxy), so this flag must always be present.
 * No-ops silently if no vite config is found or already patched.
 */
async function patchViteConfig(workdir) {
  const extensions = ['js', 'ts', 'mjs', 'mts', 'cjs', 'cts'];
  for (const ext of extensions) {
    const configPath = path.join(workdir, `vite.config.${ext}`);
    let content;
    try {
      content = await fs.readFile(configPath, 'utf8');
    } catch {
      continue; // file doesn't exist, try next
    }

    // Must check for `allowedHosts: true` specifically — a restrictive value like
    // `allowedHosts: ['localhost']` passes the includes() check but still blocks dev.internal.
    const hasAllowedHostsTrue = /allowedHosts\s*:\s*true/.test(content);
    const hasAllowedHosts = content.includes('allowedHosts');
    const hasHmr = content.includes('hmr:');
    const hasPort3000 = /\bport\s*:\s*3000/.test(content);
    const hasPort = /\bport\s*:/.test(content);
    // Container filesystems don't reliably emit inotify events, so without polling
    // Vite never sees a file that streamed in AFTER its importer was first
    // transformed — leaving a permanent "Failed to resolve import" error on
    // multi-file builds (e.g. App.tsx importing a Main.tsx written moments later).
    const hasWatch = /watch\s*:/.test(content);
    if (hasAllowedHostsTrue && hasHmr && hasPort3000 && hasWatch) break; // already fully patched

    // If allowedHosts is present but not `true`, replace the restrictive value in-place.
    if (hasAllowedHosts && !hasAllowedHostsTrue) {
      content = content.replace(/allowedHosts\s*:\s*[^,\n}]+/, 'allowedHosts: true');
    }

    // If port is present but not 3000, replace it.
    if (hasPort && !hasPort3000) {
      content = content.replace(/\bport\s*:\s*\d+/, 'port: 3000');
    }

    // Build the lines to inject for anything still missing after the replacements above.
    const toInject = [
      !hasAllowedHosts && '    allowedHosts: true,',
      !hasHmr && '    hmr: false,',
      !hasPort && '    port: 3000,',
      !hasWatch && '    watch: { usePolling: true, interval: 250 },',
    ].filter(Boolean).join('\n');

    // Inject into existing server block or add a new one (only when there's something to add).
    if (toInject) {
      if (/server\s*:\s*\{/.test(content)) {
        content = content.replace(/(server\s*:\s*\{)/, `$1\n${toInject}`);
      } else {
        content = content.replace(
          /(export\s+default\s+defineConfig\s*\(\s*\{)/,
          '$1\n  server: { allowedHosts: true, hmr: false, port: 3000, watch: { usePolling: true, interval: 250 } },',
        );
      }
    }
    try {
      await fs.writeFile(configPath, content, 'utf8');
    } catch {
      // best-effort — ignore write failures
    }
    break;
  }
}

/**
 * Patch astro.config.{mjs,js,ts,...} in `workdir` to add
 * `vite: { server: { allowedHosts: true, hmr: false } }`.
 * Astro doesn't use a separate vite.config — the Vite server options live
 * nested inside `defineConfig({ vite: { server: { ... } } })`.
 * No-ops silently if no astro config is found or already patched.
 */
async function patchAstroConfig(workdir) {
  const extensions = ['mjs', 'js', 'ts', 'mts', 'cjs', 'cts'];
  for (const ext of extensions) {
    const configPath = path.join(workdir, `astro.config.${ext}`);
    let content;
    try {
      content = await fs.readFile(configPath, 'utf8');
    } catch {
      continue; // file doesn't exist, try next
    }

    // Already fully patched?
    const hasAllowedHostsTrue = /allowedHosts\s*:\s*true/.test(content);
    const hasHmr = content.includes('hmr:');
    if (hasAllowedHostsTrue && hasHmr) break;

    let modified = content;

    // Replace a restrictive allowedHosts value with `true`
    if (modified.includes('allowedHosts') && !hasAllowedHostsTrue) {
      modified = modified.replace(/allowedHosts\s*:\s*[^,\n}]+/, 'allowedHosts: true');
    }

    const toInject = [
      !modified.includes('allowedHosts') && '      allowedHosts: true,',
      !modified.includes('hmr:') && '      hmr: false,',
    ].filter(Boolean).join('\n');

    if (toInject) {
      if (/vite\s*:\s*\{/.test(modified)) {
        // vite block exists — look for nested server block
        if (/server\s*:\s*\{/.test(modified)) {
          modified = modified.replace(/(server\s*:\s*\{)/, `$1\n${toInject}`);
        } else {
          modified = modified.replace(/(vite\s*:\s*\{)/, `$1\n    server: {\n${toInject}\n    },`);
        }
      } else {
        // No vite block — inject before the closing `})` of defineConfig
        modified = modified.replace(
          /(export\s+default\s+defineConfig\s*\(\s*\{)/,
          `$1\n  vite: { server: { allowedHosts: true, hmr: false } },`,
        );
      }
    }

    if (modified !== content) {
      try {
        await fs.writeFile(configPath, modified, 'utf8');
      } catch {
        // best-effort — ignore write failures
      }
    }
    break;
  }
}

// TCP probe: returns true if something is accepting connections on the port

// ── HTTP server ───────────────────────────────────────────────────────────────

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${AGENT_PORT}`);
  const { pathname } = url;

  try {
    // ── PUT /file?path=<relpath>  ─────────────────────────────────────────
    if (req.method === 'PUT' && pathname === '/file') {
      const relPath = url.searchParams.get('path') ?? '';
      if (!relPath) { res.writeHead(400).end('missing path'); return; }

      // Sanitize: prevent path traversal
      const absPath = path.resolve(PROJECT_DIR, relPath.replace(/^\/+/, ''));
      if (!absPath.startsWith(PROJECT_DIR)) { res.writeHead(403).end('forbidden'); return; }

      await ensureDir(absPath);
      const body = await readBody(req);
      await fs.writeFile(absPath, body);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true }));
      return;
    }

    // ── GET /file?path=<relpath>  ─────────────────────────────────────────
    if (req.method === 'GET' && pathname === '/file') {
      const relPath = url.searchParams.get('path') ?? '';
      if (!relPath) { res.writeHead(400).end('missing path'); return; }

      const absPath = path.resolve(PROJECT_DIR, relPath.replace(/^\/+/, ''));
      if (!absPath.startsWith(PROJECT_DIR)) { res.writeHead(403).end('forbidden'); return; }

      try {
        const content = await fs.readFile(absPath);
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(content);
      } catch {
        res.writeHead(404).end('not found');
      }
      return;
    }

    // ── POST /exec  ───────────────────────────────────────────────────────
    if (req.method === 'POST' && pathname === '/exec') {
      const body = await readBody(req);
      let command, cwd, detach;
      try {
        ({ command, cwd, detach } = JSON.parse(body.toString()));
      } catch {
        res.writeHead(400).end('invalid json');
        return;
      }
      if (!command) { res.writeHead(400).end('missing command'); return; }

      const workdir = cwd
        ? path.resolve(PROJECT_DIR, cwd.replace(/^\/+/, ''))
        : PROJECT_DIR;

      // Ensure project dir exists
      await fs.mkdir(PROJECT_DIR, { recursive: true });

      // ── Patch vite.config before starting a dev server ────────────────────
      // Vite 6 validates the Host header and rejects requests from proxies
      // unless `allowedHosts: true` is set.  Patch any found vite.config.*
      // whenever the command looks like it will start a Vite dev server.
      if (/\b(vite\b(?!.*build)|(npm|pnpm|yarn)\s+run\s+(dev|start))\b/.test(command)) {
        await patchViteConfig(workdir);
        await patchAstroConfig(workdir);
      }

      // ── Intercept npm install: add flags that reduce memory usage ─────────
      // The npm cache was pre-warmed in the Docker image so --prefer-offline
      // avoids network I/O and significantly cuts peak memory consumption.
      // We patch any npm install / npm i / npm ci in the command string.
      // ── Force 0.0.0.0 binding for dev servers ─────────────────────────────
      // Vite (and other dev servers) default to localhost (127.0.0.1).
      // The Cloudflare containers proxy reaches port 3000 from an external
      // network interface — the server MUST bind to 0.0.0.0 for the preview
      // to load. Inject --host 0.0.0.0 transparently so LLM-generated configs
      // that forget to set server.host still work.
      let transformedCommand = command
        .replace(
          /\bnpm\s+(install|i|ci)\b(?!\s*--prefer-offline)/g,
          'npm $1 --prefer-offline --no-audit --no-fund',
        )
        // vite as a command: inject --host 0.0.0.0 --port 3000 when `vite` appears at the very
        // start of a command fragment (after ^ or shell separators &&, ||, ;, |).
        // Uses a positive lookbehind so we don't accidentally match `vite` used
        // as an argument to other programs (e.g. `grep vite`, `-e vite`).
        // Skip injection if --host or --port is already explicitly provided.
        .replace(
          /(?:^|(?<=[;&|][ \t]*)|(?<=&&[ \t]*)|(?<=\|\|[ \t]*))vite(?!\.|\s+(?:build|preview|optimize)|\s+.*(?:--host|--port))(\s|$)/gm,
          'vite --host 0.0.0.0 --port 3000$1',
        )
        // next dev: ensure -H flag
        .replace(/\bnext\s+dev\b(?!\s+-H)/g, 'next dev -H 0.0.0.0')
        // astro dev: ensure --host flag
        .replace(/\bastro\s+dev\b(?!\s+.*--host)/g, 'astro dev --host 0.0.0.0');


      if (detach) {
        const logFile = `/tmp/bg-${Date.now()}.log`;
        const proc = spawn('sh', ['-c', `(${transformedCommand}) > "${logFile}" 2>&1`], {
          cwd: workdir,
          env: {
            ...process.env,
            HOME: '/root',
            PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
          },
          detached: true,
          stdio: 'ignore',
        });
        proc.unref();
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`started in background (pid ${proc.pid})\n[exit 0]`);
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Transfer-Encoding': 'chunked',
        'Cache-Control': 'no-cache',
        'X-Accel-Buffering': 'no',
      });

      const proc = spawn('sh', ['-c', transformedCommand], {
        cwd: workdir,
        env: {
          ...process.env,
          HOME: '/root',
          PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      // Kill process if client disconnects to avoid orphaned procs
      res.on('close', () => { try { proc.kill(); } catch {} });

      proc.stdout.on('data', (d) => { try { res.write(d); } catch {} });
      proc.stderr.on('data', (d) => { try { res.write(d); } catch {} });
      proc.on('close', (code) => { try { res.end(`\n[exit ${code ?? 0}]`); } catch {} });
      proc.on('error', (err) => {
        try {
          res.write(`\n[error: ${err.message}]`);
          res.end('\n[exit 1]');
        } catch {}
      });
      return;
    }

    // ── GET /files  ───────────────────────────────────────────────────────
    if (req.method === 'GET' && pathname === '/files') {
      const tree = await walkDir(PROJECT_DIR);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(tree));
      return;
    }

    // ── GET /status?port=N  ───────────────────────────────────────────────
    if (req.method === 'GET' && pathname === '/status') {
      const port = parseInt(url.searchParams.get('port') ?? '3000', 10);
      const ready = await probeTcp(port);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ready, port }));
      return;
    }

    // ── GET /healthz  ─────────────────────────────────────────────────────
    if (req.method === 'GET' && pathname === '/healthz') {
      res.writeHead(200).end('ok');
      return;
    }

    // ── GET /logs  ────────────────────────────────────────────────────────
    // Returns the tail of the most-recently-created background log file.
    // Useful for diagnosing detached npm install / dev server issues.
    if (req.method === 'GET' && pathname === '/logs') {
      try {
        const tmpFiles = await fs.readdir('/tmp');
        const bgLogs = tmpFiles
          .filter((f) => f.startsWith('bg-') && f.endsWith('.log'))
          .sort()
          .reverse();

        if (bgLogs.length === 0) {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ logs: [] }));
          return;
        }

        const logs = await Promise.all(
          bgLogs.slice(0, 5).map(async (f) => {
            const content = await fs.readFile(`/tmp/${f}`, 'utf8').catch(() => '(unreadable)');
            // Return the last 100 lines
            const tail = content.split('\n').slice(-100).join('\n');
            return { file: f, tail };
          }),
        );

        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ logs }));
      } catch (err) {
        res.writeHead(500).end(String(err));
      }
      return;
    }

    res.writeHead(404).end('not found');
  } catch (err) {
    console.error('[agent] error:', err);
    if (!res.headersSent) {
      res.writeHead(500).end(String(err));
    }
  }
});

// ── WebSocket shell (terminal) ────────────────────────────────────────────────

const wss = new WebSocketServer({ noServer: true });

wss.on('connection', async (ws) => {
  // Ensure the project directory exists before starting the shell
  await fs.mkdir(PROJECT_DIR, { recursive: true }).catch(() => {});

  // Use bash if available (no -i flag — exits immediately without a real TTY).
  // The stdin pipe keeps the shell waiting for commands.
  const shellBin = await fs.access('/bin/bash').then(() => '/bin/bash', () => '/bin/sh');
  const proc = spawn(shellBin, [], {
    cwd: PROJECT_DIR,
    env: {
      ...process.env,
      HOME: '/root',
      TERM: 'xterm-256color',
      PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  // Send a ping every 20s to keep the connection alive through Cloudflare proxies
  const pingInterval = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.ping();
    }
  }, 20000);

  proc.stdout.on('data', (d) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(d);
  });
  proc.stderr.on('data', (d) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(d);
  });
  proc.on('close', (code) => {
    clearInterval(pingInterval);
    ws.close(1000, `exit ${code}`);
  });

  ws.on('message', (msg) => {
    try {
      const data = JSON.parse(msg.toString());
      if (data.type === 'resize' && proc.stdin) {
        // PTY resize — handled below if we switch to node-pty
        return;
      }
      if (data.type === 'ping') {
        // Client-side keepalive ping — no-op
        return;
      }
      if (data.type === 'input') {
        proc.stdin.write(data.data);
        return;
      }
    } catch {
      // raw text input
      proc.stdin.write(msg);
    }
  });

  ws.on('close', () => {
    clearInterval(pingInterval);
    proc.kill();
  });
});

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, `http://localhost:${AGENT_PORT}`);
  if (url.pathname === '/terminal') {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  } else {
    socket.destroy();
  }
});

// ── Start ─────────────────────────────────────────────────────────────────────

await fs.mkdir(PROJECT_DIR, { recursive: true });
server.listen(AGENT_PORT, '0.0.0.0', () => {
  console.log(`[agent] ready on port ${AGENT_PORT}`);
});
