/**
 * /preview/:projectId/*  — Live preview proxy
 *
 * Forwards any request (including WebSocket) to the container's dev server on port 3000.
 * Auth-gated: user must own the project.
 *
 * Strategy:
 * - HTML: inject an ES module import-map that redirects Vite's absolute paths
 *   (/@vite/*, /node_modules/*, /src/*, ...) through this proxy. ALSO inject a
 *   path-stripping script so window.location.pathname appears as "/" to React Router.
 *   Do NOT run rewritePaths on the HTML body — the import map handles <script src>
 *   resolution in browsers that apply import maps to <script type="module" src> attrs.
 * - JavaScript: pass through UNCHANGED. JS must not be rewritten or React Router's
 *   internal default of `"/"` for basename gets mangled.
 * - CSS: pass through unchanged (Vite serves CSS as JS modules in dev mode).
 */
import { type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { queryMany, queryOne } from '~/lib/db/client';

/**
 * Rewrite absolute path attribute values in HTML (src="/...", href="/...").
 * Import maps do NOT apply to <script src> attributes, so HTML rewriting is
 * required for initial script loading (e.g. <script src="/@vite/client">).
 * Applied to HTML only — NOT to JavaScript.
 */
function rewritePaths(body: string, prefix: string): string {
  // Only rewrite absolute paths that appear in real resource-loading attributes
  // (src, href, and ES-module import/from specifiers). The previous regex
  // rewrote EVERY quoted "/..." string in the HTML — including inline JSON,
  // data-* attributes and text content — which silently corrupted asset/link
  // URLs and broke CSS/asset loading. We scope it tightly to avoid that.
  return body
    // src="/..." / href="/..." (skip protocol-relative // and Cloudflare's cdn-cgi)
    .replace(
      /\b(src|href)\s*=\s*(['"])(\/(?!\/|cdn-cgi\/))/gi,
      (_m, attr, q, slash) => `${attr}=${q}${prefix}${slash}`,
    )
    // import ... from "/..." and bare import "/..." (module specifiers in inline scripts)
    .replace(
      /\b(from|import)\s+(['"])(\/(?!\/|cdn-cgi\/))/g,
      (_m, kw, q, slash) => `${kw} ${q}${prefix}${slash}`,
    );
}

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  const projectId = params.projectId;
  if (!projectId || !/^[\w-]{1,128}$/.test(projectId)) {
    return new Response('invalid projectId', { status: 400 });
  }

  const project = await queryOne<{ id: number; status: string }>(
    env.DB,
    "SELECT id, status FROM projects WHERE id = ?",
    projectId,
  );
  if (!project || project.status === 'deleted') return new Response('not found', { status: 404 });

  // ── Access code gate ────────────────────────────────────────────────────────
  const storedRaw = await env.SESSIONS.get(`preview_access:${projectId}`);
  if (storedRaw) {
    let expectedCode: string | null = null;
    try {
      expectedCode = (JSON.parse(storedRaw) as { code: string }).code;
    } catch { /* malformed entry — treat as unprotected */ }

    if (expectedCode) {
      const cookieName = `pv_auth_${projectId}`;
      const cookieHeader = request.headers.get('cookie') ?? '';
      const cookieValue = cookieHeader
        .split(';')
        .map((c) => c.trim())
        .find((c) => c.startsWith(`${cookieName}=`))
        ?.slice(cookieName.length + 1);

      const url2 = new URL(request.url);
      const authError = url2.searchParams.get('auth_error');

      if (cookieValue !== expectedCode) {
        // Serve a minimal access code entry page
        const errorHtml = authError ? '<p style="color:#f87171;margin:0 0 12px">Incorrect code, try again.</p>' : '';
        const currentPath = url2.pathname + url2.search.replace(/[?&]auth_error=1/, '').replace(/^&/, '?');
        const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>Preview — Enter Access Code</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{min-height:100vh;display:flex;align-items:center;justify-content:center;
         background:#0f1117;font-family:system-ui,sans-serif;color:#e2e8f0}
    .card{background:#1a1d27;border:1px solid #2d3148;border-radius:16px;
          padding:32px;width:100%;max-width:360px;text-align:center}
    .icon{font-size:40px;margin-bottom:16px}
    h1{font-size:18px;font-weight:600;margin-bottom:8px}
    p.sub{font-size:13px;color:#94a3b8;margin-bottom:24px}
    input{width:100%;padding:10px 14px;border-radius:8px;border:1px solid #3d4267;
          background:#0f1117;color:#e2e8f0;font-size:20px;letter-spacing:6px;
          text-align:center;text-transform:uppercase;outline:none;margin-bottom:12px}
    input:focus{border-color:#7c6af5}
    button{width:100%;padding:11px;border-radius:8px;border:none;
           background:#7c6af5;color:#fff;font-size:14px;font-weight:600;cursor:pointer}
    button:hover{background:#6b5ce7}
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">🔒</div>
    <h1>Access Code Required</h1>
    <p class="sub">This preview is protected. Enter the access code to continue.</p>
    ${errorHtml}
    <form method="POST" action="/api/preview-auth/${projectId}">
      <input type="hidden" name="redirectTo" value="${currentPath}"/>
      <input name="code" type="text" maxlength="6" placeholder="XXXXXX" autocomplete="off" autofocus/>
      <button type="submit">Unlock Preview</button>
    </form>
  </div>
</body>
</html>`;
        return new Response(html, {
          status: 401,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
    }
  }
  // ── End access code gate ────────────────────────────────────────────────────

  // Build the container request — preserve path after /preview/<id>/
  const url = new URL(request.url);
  const subPath = params['*'] ? `/${params['*']}` : '/';
  const containerUrl = `https://container/preview/${projectId}${subPath}${url.search}`;

  // WebSocket upgrades (Vite HMR): pass through without body rewriting
  if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
    const wsRequest = new Request(containerUrl, {
      method: request.method,
      headers: request.headers,
      // @ts-expect-error - duplex for streaming
      duplex: 'half',
    });
    return env.CONTAINERS.fetch(wsRequest);
  }

  const containerRequest = new Request(containerUrl, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    // @ts-expect-error - duplex for streaming
    duplex: 'half',
  });

  const response = await env.CONTAINERS.fetch(containerRequest);
  const ct = response.headers.get('content-type') ?? '';

  // Container infrastructure errors (e.g., "container not running", "Failed to start
  // container") come back as 500/503 with plain text — no HTML content-type.
  // Replace ONLY the top-level HTML request with a bounded "Starting dev
  // server…" page (finite retries to avoid infinite loading loops).
  //
  // Do not mask module-path failures (/src/*, /@vite/*, ...): those are often real
  // Vite compile/import errors and should be surfaced to the browser, not hidden
  // behind an infinite "Building..." spinner.
  const isTopLevelHtmlRequest = subPath === '/' || subPath === '/index.html';
  if (
    (response.status === 500 || response.status === 503)
    && !/text\/html/i.test(ct)
    && isTopLevelHtmlRequest
  ) {
    const retryUrl = url.pathname + url.search;
    const startingHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>Starting dev server…</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{min-height:100vh;display:flex;flex-direction:column;align-items:center;
         justify-content:center;gap:16px;background:#0f0f10;font-family:system-ui,sans-serif;
         color:#a0a0a0}
    .spinner{width:32px;height:32px;border:3px solid #2a2a3a;border-top-color:#7c6af5;
             border-radius:50%;animation:spin .8s linear infinite}
    @keyframes spin{to{transform:rotate(360deg)}}
    p{font-size:14px}
    .hint{font-size:12px;color:#7f8798;max-width:520px;text-align:center;line-height:1.5}
    .btn{margin-top:6px;padding:8px 14px;border-radius:8px;border:1px solid #353a4d;background:#1f2333;color:#dbe2f1;cursor:pointer}
    .btn:hover{background:#2b3045}
  </style>
</head>
<body>
  <div class="spinner"></div>
  <p id="status">Starting dev server…</p>
  <p class="hint" id="hint">If this takes too long, the container may still be building dependencies.</p>
  <button class="btn" id="retryBtn" type="button">Retry now</button>
  <script>
    (function(){
      var retries=0;
      var maxRetries=12;
      var keepPollingAfterMax=false;
      var recoveryTriggered=false;
      var projectId=${JSON.stringify(projectId)};
      var statusEl=document.getElementById('status');
      var hintEl=document.getElementById('hint');
      var retryBtn=document.getElementById('retryBtn');

      function setText(el,text){ if(el) el.textContent=text; }

      function getBuildState(){
        return fetch('/api/container/'+projectId+'/status?health=build',{cache:'no-store'})
          .then(function(r){ return r.ok ? r.json() : null; })
          .then(function(payload){
            var s=(payload&&payload.build&&payload.build.status||'').toLowerCase();
            var err=payload&&payload.build&&payload.build.errorMessage;
            return { status:s, error: typeof err==='string' ? err : null };
          })
          .catch(function(){ return { status:'', error:null }; });
      }

      function triggerRecovery(reason){
        if(recoveryTriggered) return Promise.resolve();
        recoveryTriggered=true;
        setText(statusEl,'Attempting automatic recovery…');
        setText(hintEl,'Detected '+reason+'. Restarting install/dev server in the background.');
        var cmd='if [ -f pnpm-lock.yaml ]; then pnpm install --prefer-offline && pnpm run dev; elif [ -f yarn.lock ]; then yarn install && yarn dev; else npm install --prefer-offline --no-audit --no-fund && npm run dev; fi';
        return fetch('/api/container/'+projectId+'/exec',{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body: JSON.stringify({ command: cmd, detach: true })
        }).catch(function(){});
      }

      function check(){
        Promise.all([
          fetch(${JSON.stringify(retryUrl)},{cache:'no-store'}).catch(function(){ return null; }),
          getBuildState(),
        ])
          .then(function(results){
            var resp=results[0];
            var build=results[1] || { status:'', error:null };

            if(resp && resp.status===200){ location.reload(); return; }

            var isBuilding = build.status==='queued' || build.status==='processing';
            var isFailed = build.status==='failed';

            if(isFailed){
              triggerRecovery('build failure').finally(function(){ schedule(true); });
              return;
            }

            retries++;

            if(isBuilding){
              setText(statusEl,'Still building your project…');
              setText(hintEl,'The build is in progress. Preview will appear automatically once ready.');
            } else {
              setText(statusEl,'Starting dev server… (attempt '+Math.min(retries,maxRetries)+'/'+maxRetries+')');
              setText(hintEl,'Checking readiness and recovering automatically if startup fails.');
            }

            if(retries>=maxRetries){
              if(!keepPollingAfterMax){
                keepPollingAfterMax=true;
                triggerRecovery('slow startup').finally(function(){ schedule(true); });
                return;
              }
              setText(statusEl,'Still preparing preview…');
              setText(hintEl,'Auto-recovery is active. You can keep this tab open; preview will load when ready.');
              schedule(true);
              return;
            }

            schedule(false);
          })
          .catch(function(){
            retries++;
            if(retries>=maxRetries){
              if(!keepPollingAfterMax){
                keepPollingAfterMax=true;
              }
              setText(statusEl,'Still preparing preview…');
              setText(hintEl,'Transient network issue. Auto-recovery will keep checking in the background.');
              schedule(true);
              return;
            }
            schedule(false);
          });
      }

      function schedule(slow){
        var delay = slow ? 8000 : Math.min(2000+retries*500,6000);
        setTimeout(check,delay);
      }

      if(retryBtn){ retryBtn.addEventListener('click', function(){ retries=0; check(); }); }
      setTimeout(check,3000);
    })();
  </script>
</body>
</html>`;
    return new Response(startingHtml, {
      status: 503,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Cross-Origin-Embedder-Policy': 'credentialless',
        'Cross-Origin-Resource-Policy': 'cross-origin',
      },
    });
  }

  // COEP is required on all responses so the preview iframe doesn't get blocked.
  const addCoep = (h: Headers) => {
    h.set('Cross-Origin-Embedder-Policy', 'credentialless');
    return h;
  };

  // Load project env vars from D1 so we can inject VITE_* into JS and HTML.
  let projectEnvVars: Record<string, string> = {};
  try {
    const rows = await queryMany<{ key: string; value: string }>(
      env.DB,
      'SELECT key, value FROM project_env_vars WHERE project_id = ?',
      projectId,
    );
    for (const { key, value } of rows) {
      projectEnvVars[key] = value;
    }
  } catch { /* non-fatal */ }

  // Connectivity safety net: if the database connection env vars are missing from D1
  // (e.g. the container booted before they were synced, or a sync failed), derive them
  // from the project's R2 connection config so the generated app is never left talking
  // to an empty URL/key. D1 values always win when present.
  try {
    if (!projectEnvVars.VITE_NOVADB_URL || !projectEnvVars.VITE_NOVADB_KEY) {
      const ndbObj = await env.R2.get(`projects/${projectId}/novadb.json`);
      if (ndbObj) {
        const ndb = await ndbObj.json<{ anonKey: string }>();
        const novaDbUrl = `${env.PUBLIC_APP_URL}/api/novadb/${projectId}`;
        projectEnvVars.VITE_NOVADB_URL ??= novaDbUrl;
        projectEnvVars.VITE_NOVADB_KEY ??= ndb.anonKey;
        projectEnvVars.NOVADB_URL ??= novaDbUrl;
        projectEnvVars.NOVADB_KEY ??= ndb.anonKey;
      }
    }

    if (!projectEnvVars.VITE_SUPABASE_URL || !projectEnvVars.VITE_SUPABASE_ANON_KEY) {
      const sbObj = await env.R2.get(`projects/${projectId}/supabase.json`);
      if (sbObj) {
        const sb = await sbObj.json<{ url: string; anonKey: string }>();
        projectEnvVars.SUPABASE_URL ??= sb.url;
        projectEnvVars.VITE_SUPABASE_URL ??= sb.url;
        projectEnvVars.SUPABASE_ANON_KEY ??= sb.anonKey;
        projectEnvVars.VITE_SUPABASE_ANON_KEY ??= sb.anonKey;
        projectEnvVars.NEXT_PUBLIC_SUPABASE_URL ??= sb.url;
        projectEnvVars.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= sb.anonKey;
      }
    }
  } catch { /* non-fatal — R2 fallback is best-effort */ }

  // Non-HTML responses: pass through, but bust the browser cache for user
  // source files. Without this, browsers re-use stale JS/CSS across page loads
  // even after the user saves changes — Vite's internal module graph may return
  // 304 Not Modified via ETag even when the content on disk has changed.
  //
  // We leave node_modules / Vite internals cacheable (they never change during
  // a session) to avoid re-fetching hundreds of vendor chunks on every load.
  if (!/text\/html/i.test(ct) || !response.body) {
    const headers = addCoep(new Headers(response.headers));

    const isVendor = (
      subPath.includes('/node_modules/') ||
      subPath.includes('/@vite/') ||
      subPath.startsWith('/@id/') ||
      subPath.startsWith('/@fs/')
    );

    if (!isVendor) {
      // User source file — must never be served stale.
      headers.set('Cache-Control', 'no-store');
      headers.delete('etag');
      headers.delete('last-modified');
    }

    // Patch Vite's import.meta.env injection in user JS files so that:
    //  1. VITE_* env vars from D1 are always available (even if the container
    //     started before the vars were added, e.g. after Supabase connect), and
    //  2. BASE_URL reflects the preview path prefix (/preview/<id>/). The dev
    //     server runs with Vite base "/", so BASE_URL is "/" — but the app is
    //     actually served under /preview/<id>/. Routed apps that use
    //     `<BrowserRouter basename={import.meta.env.BASE_URL}>` would otherwise
    //     match NO route and render a blank screen. Overriding BASE_URL here
    //     makes client-side routing work for every web app under the proxy.
    const isJs = /javascript/i.test(ct) || subPath.endsWith('.js') || subPath.endsWith('.ts') || subPath.endsWith('.jsx') || subPath.endsWith('.tsx');
    if (isJs && !isVendor) {
      const jsText = await response.text();
      if (jsText.includes('import.meta.env = {')) {
        const baseUrlValue = `/preview/${projectId}/`; // e.g. "/preview/p_xxx/"
        const merged = jsText.replace(
          /import\.meta\.env = \{([^}]*)\}/,
          (_match, inner: string) => {
            const envEntries = Object.entries(projectEnvVars)
              .map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
            // Force BASE_URL to the preview prefix so basename-aware routers work.
            envEntries.push(`${JSON.stringify('BASE_URL')}: ${JSON.stringify(baseUrlValue)}`);
            // Strip any pre-existing BASE_URL from Vite's injected object so ours wins.
            const cleanedInner = inner.replace(/"BASE_URL"\s*:\s*"[^"]*"\s*,?/, '').replace(/,\s*$/, '');
            return `import.meta.env = {${cleanedInner}, ${envEntries.join(', ')}}`;
          },
        );
        return new Response(merged, { status: response.status, statusText: response.statusText, headers });
      }
      // Body was consumed by .text() — re-wrap it
      return new Response(jsText, { status: response.status, statusText: response.statusText, headers });
    }

    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }

  // HTML response: inject importmap + path-stripping script.
  //
  // 1. importmap: maps Vite's absolute module specifiers through this proxy.
  //    Modern browsers apply the importmap to <script type="module" src> attrs
  //    as well as import/export declarations inside module scripts.
  //    We list original (un-prefixed) Vite paths as keys so already-prefixed
  //    paths (which start with /preview/...) don't get double-prefixed.
  //
  // 2. Path-strip script: makes window.location.pathname appear as "/" to
  //    React Router before React boots, so routing works without a basename.
  //
  // Step 1: prefix will be used for both HTML rewriting and the import map.
  // HTML src/href attrs need rewriting (import maps don't apply to <script src>).
  // Import map keys are original (un-prefixed) paths, so they only match imports
  // inside JS modules — rewritten paths (/preview/id/...) won't trigger them.

  const prefix = `/preview/${projectId}`;

  const viteEnvPatch = Object.entries(projectEnvVars).length > 0
    ? `<script>
(function(){
  var env=${JSON.stringify(projectEnvVars)};
  // Inject under all names used by AI-generated novadb.js clients:
  //   window.__NOVA_ENV__  — current template (auto-db.ts buildIntegrationMessage)
  //   window.NOVA_ENV      — legacy name used in older generated projects
  //   globalThis.__VITE_INJECTED_ENV__ — kept for backward compat with any internal use
  if(typeof window.__NOVA_ENV__==="undefined") window.__NOVA_ENV__=env;
  if(typeof window.NOVA_ENV==="undefined") window.NOVA_ENV=env;
  if(typeof globalThis.__VITE_INJECTED_ENV__==="undefined") globalThis.__VITE_INJECTED_ENV__=env;
})();
</script>`
    : '';

  const importMap = JSON.stringify({
    imports: {
      [`/@vite/`]: `${prefix}/@vite/`,
      [`/@react-refresh`]: `${prefix}/@react-refresh`,
      [`/@id/`]: `${prefix}/@id/`,
      [`/@fs/`]: `${prefix}/@fs/`,
      [`/node_modules/`]: `${prefix}/node_modules/`,
      [`/src/`]: `${prefix}/src/`,
      [`/components/`]: `${prefix}/components/`,
      [`/pages/`]: `${prefix}/pages/`,
      [`/hooks/`]: `${prefix}/hooks/`,
      [`/utils/`]: `${prefix}/utils/`,
      [`/lib/`]: `${prefix}/lib/`,
      [`/assets/`]: `${prefix}/assets/`,
      [`/store/`]: `${prefix}/store/`,
      [`/context/`]: `${prefix}/context/`,
    },
  });

  const base = `${prefix}/`;

  // Polling script — auto-reloads the standalone preview URL when files change.
  // Skipped when the page is embedded in the NovaArc app iframe (window.parent !==
  // window) because the parent app manages reloads via ?t= cache-busting.
  const pollingScript = `<script>
(function(){
  if(window.parent!==window)return;
  var pid="${projectId}";
  var last=null;
  function poll(){
    fetch("/api/project/"+pid+"/mtime",{cache:"no-store"})
      .then(function(r){return r.text();})
      .then(function(v){
        if(last!==null&&v!==last){location.reload();}
        last=v;
      })
      .catch(function(){});
    setTimeout(poll,3000);
  }
  setTimeout(poll,1500);
})();
</script>`;

  // Error-reporter script — captures uncaught JS errors and unhandled promise
  // rejections inside the preview iframe and forwards them to the parent frame
  // via postMessage so the auto-fix loop can react to runtime failures.
  // Also detects two silent-failure classes that throw no JS error:
  //   1. Blank render — the app mount point stays empty after load.
  //   2. Broken assets — img/video/css resources that 404 or fail to load.
  // Only active when embedded (window.parent !== window).
  const errorReporterScript = `<script>
(function(){
  if(window.parent===window)return;
  function send(msg){
    try{window.parent.postMessage({type:"nova-arc-error",message:msg},"*");}catch(e){}
  }

  // ── Network in-flight tracking ───────────────────────────────────────────
  // Used to suppress false "blank" reports while the app is still fetching its
  // initial data (very common for SPAs that render after an async load).
  var inflight=0, lastNetAt=0;

  // ── Database connectivity detection ──────────────────────────────────────
  // A failed call to the project's database (NovaArc DB proxy or Supabase) means
  // the app is not fully connected. Report ONCE so the parent can self-heal
  // (re-sync credentials) and, if that fails, hand a targeted fix to the LLM.
  var dbDownReported=false;
  var NOVADB_PATH="/api/novadb/${projectId}";
  function reportDbDown(url,kind){
    if(dbDownReported)return;
    dbDownReported=true;
    send("[db-connectivity] The app could not reach its database ("+kind+") at "+url+". The database is provisioned and its credentials are injected as env vars (VITE_NOVADB_URL/VITE_NOVADB_KEY for NovaArc, or VITE_SUPABASE_URL/VITE_SUPABASE_ANON_KEY for Supabase) — the connection is misconfigured or the client code reads them incorrectly.");
  }
  function looksLikeDb(url){
    if(!url)return 0;
    if(url.indexOf(NOVADB_PATH)>-1)return 1;
    if(url.indexOf(".supabase.")>-1)return 2;
    return 0;
  }

  try{
    var _fetch=window.fetch;
    if(typeof _fetch==="function"){
      window.fetch=function(){
        inflight++; lastNetAt=Date.now();
        var _u=""; try{ _u=(arguments[0]&&arguments[0].url)||String(arguments[0]||""); }catch(_){}
        var _db=looksLikeDb(_u);
        var done=function(){ inflight=Math.max(0,inflight-1); lastNetAt=Date.now(); };
        try{
          return _fetch.apply(this,arguments).then(function(r){
            done();
            if(_db===1 && (r.status===404||r.status===502||r.status===503)){ reportDbDown(_u,"server "+r.status); }
            return r;
          },function(e){
            done();
            if(_db){ reportDbDown(_u,"network error"); }
            throw e;
          });
        }
        catch(e){ done(); if(_db){ reportDbDown(_u,"network error"); } throw e; }
      };
    }
    var _open=window.XMLHttpRequest&&window.XMLHttpRequest.prototype.open;
    if(_open){
      window.XMLHttpRequest.prototype.open=function(){
        this.addEventListener("loadstart",function(){inflight++;lastNetAt=Date.now();});
        var fin=function(){inflight=Math.max(0,inflight-1);lastNetAt=Date.now();};
        this.addEventListener("loadend",fin);
        return _open.apply(this,arguments);
      };
    }
  }catch(e){}
  function netQuiet(now){ return inflight===0 && (lastNetAt===0 || now-lastNetAt>1500); }

  window.addEventListener("error",function(e){
    var msg=(e.error&&e.error.stack)||e.message||String(e);
    if(msg)send(msg);
  });
  window.addEventListener("unhandledrejection",function(e){
    var r=e.reason;
    var msg=(r&&r.stack)||(r&&r.message)||String(r)||"Unhandled promise rejection";
    send(msg);
  });

  // ── Broken-asset detection (resource load errors don't bubble → capture) ──
  // Debounced + settle-confirmed: a single transient/lazy load error during
  // first paint must NOT trigger an auto-fix. We wait, then re-verify the same
  // element is still in the DOM and still failed before reporting.
  var brokenReported={};
  document.addEventListener("error",function(e){
    var t=e.target;
    if(!t||!t.tagName)return;
    var tag=t.tagName.toLowerCase();
    if(tag!=="img"&&tag!=="video"&&tag!=="source"&&tag!=="link")return;
    var url=t.currentSrc||t.src||t.href||"";
    if(!url||url.indexOf("data:")===0||url.indexOf("blob:")===0)return;
    if(brokenReported[url])return;
    brokenReported[url]=1;
    setTimeout(function(){
      // Re-verify after a settle window: skip if the element was removed,
      // if it later loaded successfully, or if the src changed (retry/lazy).
      try{
        if(!t.isConnected){return;}
        var nowUrl=t.currentSrc||t.src||t.href||"";
        if(nowUrl!==url){return;}
        if(tag==="img"&&t.complete&&t.naturalWidth>0){return;}
        if((tag==="video")&&t.readyState>=2){return;}
      }catch(_){}
      send("[broken-asset] Failed to load "+tag+" resource: "+url+" (broken or 404). Use ONLY asset URLs from the project visual manifest (served under /asset/...). Replace or remove this reference.");
    },2500);
  },true);

  // ── Blank-render detection (app mounts nothing, no JS error thrown) ──
  var blankReported=false;
  function mountPoint(){
    return document.getElementById("root")||document.getElementById("app")||document.querySelector("#__next")||null;
  }
  function isBlank(){
    var m=mountPoint();
    if(m){
      if(m.children&&m.children.length>0)return false;
      if((m.textContent||"").trim().length>0)return false;
      if(m.querySelector&&m.querySelector("canvas,svg,img,video"))return false;
      return true;
    }
    var b=document.body;
    if(!b)return false;
    if(b.querySelector&&b.querySelector("*:not(script):not(style):not(link)"))return false;
    return (b.textContent||"").trim().length===0;
  }
  // Sustained-blank evaluator used by the always-alive heartbeat below. Blank is
  // only confirmed after the mount point stays empty for a CONTINUOUS window
  // (never a single sample) so slow first-build mounts, async data fetching and
  // React Suspense fallbacks are never falsely flagged as failures.
  var blankSince=0;            // timestamp the page first looked blank (0 = not blank)
  var BLANK_CONFIRM_MS=5000;  // must remain blank this long (after grace) to report
  function evalBlank(now){
    if(blankReported)return;
    if(!isBlank()){ blankSince=0; return; }   // content appeared → clear the timer
    // Never flag as blank while the app is still fetching its initial data —
    // SPAs commonly render only after an async load completes.
    if(!netQuiet(now)){ blankSince=now; return; }
    if(blankSince===0){ blankSince=now; return; }
    if(now-blankSince>=BLANK_CONFIRM_MS){
      blankReported=true;
      send("[blank-render] The preview loaded but rendered no visible content (the app mount point is empty). The root component likely threw during render, the entry file failed to mount the app, or a top-level import is broken. Inspect the entry file (e.g. src/main.jsx, src/index.js) and the root App component.");
    }
  }

  // ── Contrast detection (white-on-light / dark-on-dark, no JS error thrown) ──
  var contrastReported=false;
  function parseRGB(str){
    var m=(str||"").match(/rgba?\\(([^)]+)\\)/);
    if(!m)return null;
    var p=m[1].split(",").map(function(x){return parseFloat(x);});
    if(p.length<3)return null;
    return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1};
  }
  function relLum(c){
    var f=function(v){v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);};
    return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b);
  }
  function ratio(a,b){
    var l1=relLum(a),l2=relLum(b);
    var hi=Math.max(l1,l2),lo=Math.min(l1,l2);
    return (hi+0.05)/(lo+0.05);
  }
  function effectiveBg(el){
    var node=el;
    while(node&&node!==document.documentElement){
      var cs=getComputedStyle(node);
      if(cs.backgroundImage&&cs.backgroundImage!=="none")return {img:true,node:node};
      var bg=parseRGB(cs.backgroundColor);
      if(bg&&bg.a>0.5)return {color:bg,node:node};
      node=node.parentElement;
    }
    return {color:{r:255,g:255,b:255,a:1},node:document.body};
  }
  function checkContrast(){
    if(contrastReported)return;
    var nodes=document.querySelectorAll("h1,h2,h3,h4,p,a,li,span,button,label");
    var worst=null;
    for(var i=0;i<nodes.length&&i<400;i++){
      var el=nodes[i];
      var txt=(el.textContent||"").trim();
      if(txt.length<2)continue;
      var rect=el.getBoundingClientRect();
      if(rect.width<8||rect.height<8)continue;
      var cs=getComputedStyle(el);
      if(cs.visibility==="hidden"||cs.display==="none"||parseFloat(cs.opacity)<0.5)continue;
      var fg=parseRGB(cs.color);
      if(!fg||fg.a<0.5)continue;
      var bgInfo=effectiveBg(el);
      if(bgInfo.img)continue; // image bg handled by the scrim rule, not measurable here
      var r=ratio(fg,bgInfo.color);
      // Only flag egregious failures (ratio < 2.0 ~ white-on-white/near). 4.5 is the
      // WCAG goal but flagging that strictly would spam; we report only broken cases.
      if(r<2.0){
        if(!worst||r<worst.r){
          worst={r:r,tag:el.tagName.toLowerCase(),snippet:txt.slice(0,60),
            fg:cs.color,bg:"rgb("+bgInfo.color.r+","+bgInfo.color.g+","+bgInfo.color.b+")"};
        }
      }
    }
    if(worst){
      contrastReported=true;
      // ADVISORY ONLY: contrast is cosmetic and was a major source of false
      // auto-fix loops that rewrote working code. We log it for diagnostics but
      // intentionally do NOT postMessage it to the parent (no auto-fix trigger).
      try{console.warn("[novaarc:contrast-advisory] <"+worst.tag+"> \\""+worst.snippet+"\\" "+
        worst.fg+" on "+worst.bg+" ratio "+worst.r.toFixed(2)+":1");}catch(_){}
    }
  }

  function runProbes(){ if(!blankReported&&isBlank()){blankSince=blankSince||Date.now();} setTimeout(checkContrast,300); }
  void runProbes;

  // ── Settled-image sweep (catches blocked / silent-fail images) ──────────────
  // Some failures (cross-origin ORB blocking, opaque 4xx) do NOT reliably fire an
  // element "error" event, so a stock/external image can sit on the page at 0x0
  // with no signal. After the mount grace period we sweep every <img>: any that
  // is settled (complete) but has zero natural size is broken. Deduped via the
  // same brokenReported map so it never double-reports with the error listener.
  function scanBrokenImages(){
    var imgs=document.getElementsByTagName("img");
    for(var i=0;i<imgs.length&&i<200;i++){
      var im=imgs[i];
      var url=im.currentSrc||im.src||"";
      if(!url||url.indexOf("data:")===0||url.indexOf("blob:")===0)continue;
      if(brokenReported[url])continue;
      if(!im.complete)continue;                 // still loading → judge later
      if(im.naturalWidth>0)continue;            // loaded fine
      // A lazy image that has never scrolled into view legitimately has no bytes yet.
      if(im.getAttribute("loading")==="lazy"){ var r=im.getBoundingClientRect(); if(r.width===0&&r.height===0)continue; }
      brokenReported[url]=1;
      send("[broken-asset] Image failed to load (0x0 — blocked or 404): "+url+". Cross-origin / external stock URLs (unsplash, pexels, picsum, placeholder) are commonly blocked in the preview. Use ONLY project-hosted asset URLs (served under /asset/...). Replace or remove this reference.");
    }
  }

  // ── Always-alive preview health heartbeat ───────────────────────────────────
  // Re-checks blank + contrast on a steady interval (not a single shot) so the
  // FIRST build is verified reliably and SPA route changes that blank the screen
  // are caught too. It is deliberately patient: a sustained-blank window plus an
  // initial grace period means a slow-mounting first build is never false-flagged,
  // while a genuinely broken render is always detected and auto-fixed.
  var graceUntil=0, hbDeadline=0, hbTimer=null, contrastChecks=0, imgSweeps=0;
  function arm(ttlMs){
    var now=Date.now();
    graceUntil=now+4000;          // let the app mount before judging it
    hbDeadline=now+(ttlMs||60000);
  }
  function tick(){
    var now=Date.now();
    if(now>=graceUntil){
      evalBlank(now);
      // contrast only matters once real content is on screen; check a few times
      if(!blankReported&&!contrastReported&&!isBlank()&&contrastChecks<8){
        contrastChecks++;
        checkContrast();
      }
      // sweep for blocked / silent-fail images a few times after content appears
      if(!blankReported&&!isBlank()&&imgSweeps<6){
        imgSweeps++;
        scanBrokenImages();
      }
    }
    hbTimer = now<hbDeadline ? setTimeout(tick,1500) : null;
  }
  function startHeartbeat(){
    arm(60000);
    if(!hbTimer)hbTimer=setTimeout(tick,1500);
  }
  // Re-arm when the SPA navigates — a route change can unmount everything and a
  // newly-broken route should be re-evaluated from a clean slate.
  function rearm(){
    blankReported=false; blankSince=0; contrastReported=false; contrastChecks=0; imgSweeps=0;
    arm(30000);
    if(!hbTimer)hbTimer=setTimeout(tick,1500);
  }
  ["pushState","replaceState"].forEach(function(m){
    var orig=window.history[m];
    if(typeof orig!=="function")return;
    window.history[m]=function(){ var r=orig.apply(this,arguments); try{rearm();}catch(e){} return r; };
  });
  window.addEventListener("popstate",function(){ try{rearm();}catch(e){} });
  if(document.readyState==="complete"){startHeartbeat();}
  else{window.addEventListener("load",startHeartbeat);}
})();
</script>`;

  const injection = `<script type="importmap">${importMap}</script>
<script>
(function(){
  // base WITH trailing slash (for startsWith checks)
  // baseNS WITHOUT trailing slash (for string concatenation — avoids regex with backslash)
  var base="${prefix}/";
  var baseNS="${prefix}";

    // Vite HMR in proxied previews can compute ws URLs against root ('/').
    // Rewrite them to /preview/:projectId/* so websocket upgrades hit this route.
    var NativeWS=window.WebSocket;
    if(typeof NativeWS==="function"){
      window.WebSocket=function(url,protocols){
        try{
          var raw=typeof url==="string"?url:String(url||"");
          // Root-relative websocket path (e.g. '/?token=...') -> preview-prefixed path
          if(raw.startsWith("/")){
            raw=baseNS+raw;
          // Absolute same-origin ws URL -> preview-prefixed path
          }else if(raw.startsWith("ws://")||raw.startsWith("wss://")){
            var u=new URL(raw,window.location.origin);
            if(u.host===window.location.host){
              if(!u.pathname.startsWith(base)){
                u.pathname=baseNS+u.pathname;
              }
              raw=u.toString();
            }
          }
          return new NativeWS(raw,protocols);
        }catch(_){
          return new NativeWS(url,protocols);
        }
      };
      window.WebSocket.prototype=NativeWS.prototype;
    }

    // NOTE: We intentionally do NOT rewrite window.location.pathname to '/'.
    // Doing so can cause Vite HMR to target root websocket URLs
    // (wss://host/?token=...), which bypasses /preview/:projectId proxy routing
    // and produces handshake-200 failures.
})();
</script>
${pollingScript}
${errorReporterScript}`;

  const body = await response.text();
  const rewritten = rewritePaths(body, prefix);
  const final = rewritten.replace(/<head>/i, '<head>' + viteEnvPatch + injection);

  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  // Prevent browser from caching the HTML — every visit/refresh must hit the
  // live Vite dev server so users always see the latest version of their project.
  headers.set('Cache-Control', 'no-store');
  headers.delete('etag');
  headers.delete('last-modified');
  addCoep(headers);

  return new Response(final, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
