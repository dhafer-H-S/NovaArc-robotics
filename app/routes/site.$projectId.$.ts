/**
 * /site/:projectId/*  — Serve a statically-deployed project from R2
 *
 * Looks up the latest deploy for the project, then serves the
 * corresponding R2 object. Falls back to index.html for SPA routing.
 *
 * Visibility: if the project was published as "private", only the
 * authenticated owner can view it — everyone else gets a 403 page.
 */
import { type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { queryMany, queryOne } from '~/lib/db/client';
import { getAuthUser } from '~/lib/middleware/auth';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  let projectId = params.projectId;

  // Custom domain support: if the Host header matches a verified custom domain,
  // look up the project by domain instead of by ID from the URL path.
  const host = request.headers.get('Host') ?? '';
  if (host && !host.includes('pages.dev') && !host.includes('localhost')) {
    const domainProject = await queryOne<{ id: string; status: string }>(
      env.DB,
      "SELECT id, status FROM projects WHERE custom_domain = ? AND status != 'deleted'",
      host,
    ).catch(() => null);
    if (domainProject) {
      projectId = domainProject.id;
    }
  }

  if (!projectId || !/^[\w-]{1,128}$/.test(projectId)) {
    return new Response('not found', { status: 404 });
  }

  // Verify project exists and is not deleted
  const project = await queryOne<{ id: string; status: string; owner_user_id: string }>(
    env.DB,
    'SELECT id, status, owner_user_id FROM projects WHERE id = ?',
    projectId,
  );

  if (!project || project.status === 'deleted') {
    return new Response('not found', { status: 404 });
  }

  // Private visibility gate: if the project was published privately,
  // only the authenticated owner may view the static site.
  const visibilityRaw = await env.SESSIONS.get(`site_visibility:${projectId}`).catch(() => null);
  if (visibilityRaw === 'private') {
    const user = await getAuthUser(request, env, 'site-loader').catch(() => null);
    if (!user || String(user.id) !== String(project.owner_user_id)) {
      return new Response(
        `<!DOCTYPE html><html><body style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0f1117;color:#94a3b8">
          <div style="text-align:center">
            <p style="font-size:2rem;margin-bottom:8px">🔒</p>
            <p style="font-size:1.1rem;font-weight:600;color:#e2e8f0">Private Site</p>
            <p style="font-size:0.875rem;margin-top:8px">This project is private. Sign in as the owner to view it.</p>
            <a href="/login" style="display:inline-block;margin-top:16px;padding:8px 20px;background:#7c6af5;color:#fff;border-radius:8px;text-decoration:none;font-size:0.875rem">Sign in</a>
          </div>
        </body></html>`,
        { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      );
    }
  }

  // Get the latest deploy
  const deploy = await queryOne<{ r2_prefix: string }>(
    env.DB,
    'SELECT r2_prefix FROM project_deploys WHERE project_id = ? ORDER BY created_at DESC LIMIT 1',
    projectId,
  );

  if (!deploy) {
    return new Response(
      `<!DOCTYPE html><html><body style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0f1117;color:#94a3b8">
        <div style="text-align:center">
          <p style="font-size:2rem;margin-bottom:8px">🚀</p>
          <p style="font-size:1.1rem;font-weight:600;color:#e2e8f0">No deployment yet</p>
          <p style="font-size:0.875rem;margin-top:8px">Click "Publish" in your project to deploy a static build.</p>
        </div>
      </body></html>`,
      { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    );
  }

  // Load project env vars so we can inject VITE_* values into the served HTML.
  // This ensures NovaArc Database credentials are available even in static builds
  // where Vite had no env vars at build time.
  let projectEnvVars: Record<string, string> = {};
  try {
    const rows = await queryMany<{ key: string; value: string }>(
      env.DB,
      'SELECT key, value FROM project_env_vars WHERE project_id = ? AND key LIKE ?',
      projectId,
      'VITE_%',
    );
    for (const { key, value } of rows) {
      projectEnvVars[key] = value;
    }
  } catch { /* non-fatal */ }

  // Determine the file path to serve
  const subPath = (params['*'] ?? '').replace(/^\/+/, '') || 'index.html';
  const siteBase = `/site/${projectId}`;

  async function serveFile(path: string): Promise<R2ObjectBody | null> {
    return env.R2.get(`${deploy!.r2_prefix}/${path}`);
  }

  let obj: R2ObjectBody | null = await serveFile(subPath);

  // SPA fallback: if path not found and looks like a route (no extension), serve index.html
  const isHtmlFallback = !obj && !subPath.includes('.');
  if (isHtmlFallback) {
    obj = await serveFile('index.html');
  }

  if (!obj) {
    return new Response('not found', { status: 404 });
  }

  const headers = new Headers();
  const ct = obj.httpMetadata?.contentType ?? guessContentType(subPath);
  headers.set('Content-Type', ct);

  const isHtml = subPath === 'index.html' || isHtmlFallback || ct.includes('text/html');
  const isMedia = /^(video|audio)\//i.test(ct);

  // Honor HTTP Range for media (video/audio) so the published site can stream + seek.
  // Browsers (Safari especially) refuse to play media served as a single 200; they
  // need 206 Partial Content + Accept-Ranges. Without this, published promo videos
  // and audio tracks appear broken on the live /site/ link.
  const rangeHeader = request.headers.get('range');
  if (isMedia && rangeHeader && !isHtml) {
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Access-Control-Allow-Origin', '*');
    const total = obj.size;
    const match = /bytes=(\d*)-(\d*)/i.exec(rangeHeader);
    if (match && typeof total === 'number') {
      const startRaw = match[1];
      const endRaw = match[2];
      let start: number;
      let end: number;
      if (startRaw === '' && endRaw !== '') {
        start = Math.max(0, total - Number(endRaw));
        end = total - 1;
      } else {
        start = Number(startRaw || 0);
        end = endRaw !== '' ? Math.min(Number(endRaw), total - 1) : total - 1;
      }
      if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < total) {
        const rangedObj = await env.R2.get(`${deploy.r2_prefix}/${subPath}`, {
          range: { offset: start, length: end - start + 1 },
        });
        if (rangedObj && rangedObj.body) {
          headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
          headers.set('Content-Length', String(end - start + 1));
          headers.set('Cache-Control', 'public, max-age=31536000, immutable');
          return new Response(rangedObj.body, { status: 206, headers });
        }
      }
    }
  }
  if (isMedia) {
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Access-Control-Allow-Origin', '*');
  }

  // Cache policy:
  // - HTML is always no-store (must reflect latest deploy immediately)
  // - Fingerprinted assets can be immutable
  // - Non-fingerprinted assets are no-store to avoid stale rebuilds
  if (isHtml) {
    headers.set('Cache-Control', 'no-store');
  } else {
    const fileName = subPath.split('/').pop() ?? '';
    const isFingerprinted = /[-.][a-f0-9]{8,}\./i.test(fileName);
    headers.set(
      'Cache-Control',
      isFingerprinted ? 'public, max-age=31536000, immutable' : 'no-store',
    );
  }

  // For HTML files, rewrite absolute asset paths so they resolve under /site/:projectId/.
  // Vite builds output href="/assets/..." and src="/assets/..." which would otherwise
  // resolve to the host app's static files instead of the R2 bucket.
  if (isHtml) {
    const raw = await obj.text();
    const rewritten = raw
      // href="/... and src="/... (but not href="// or src="//  which are protocol-relative)
      .replace(/((?:href|src|action)=")\/(?!\/)/g, `$1${siteBase}/`)
      // url(/... inside inline styles
      .replace(/url\(\/(?!\/)/g, `url(${siteBase}/`);

    // Inject VITE_* env vars as window.__NOVA_ENV__ so the app can read them at runtime.
    // Also patches window.fetch to intercept bare NovaArc DB API calls (e.g. /query, /auth/*)
    // that older builds emit when VITE_NOVADB_URL was baked as "" at build time.
    // NOTE: avoid backslash escape sequences inside this template literal (they get consumed
    // by the JS template engine before the string reaches the browser).
    const envScript = Object.keys(projectEnvVars).length > 0
      ? `<script>(function(){
var e=${JSON.stringify(projectEnvVars)};
window.__NOVA_ENV__=e;
var _b=e.VITE_NOVADB_URL||'';
var _k=e.VITE_NOVADB_KEY||'';
if(!_b)return;
var _f=window.fetch.bind(window);
var _re=new RegExp('^/(query|migrate|auth)(/|$)');
window.fetch=function(input,init){
  var url=typeof input==='string'?input:(input&&input.url)||'';
  if(url&&_re.test(url)){
    var h=Object.assign({},init&&init.headers,{'Authorization':'Bearer '+_k});
    return _f(_b+url,Object.assign({},init,{headers:h}));
  }
  return _f(input,init);
};
})();</script>`
      : '';
    const final = envScript
      ? rewritten.replace(/<head>/i, `<head>${envScript}`)
      : rewritten;

    return new Response(final, { status: 200, headers });
  }

  return new Response(obj.body, { status: 200, headers });
}

function guessContentType(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    html: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'application/javascript; charset=utf-8',
    mjs: 'application/javascript; charset=utf-8',
    json: 'application/json',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    ico: 'image/x-icon',
    woff: 'font/woff',
    woff2: 'font/woff2',
    txt: 'text/plain',
    xml: 'application/xml',
  };
  return map[ext] ?? 'application/octet-stream';
}
