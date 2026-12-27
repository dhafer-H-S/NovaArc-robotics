/**
 * POST /api/projects/:id/deploy
 *
 * Receives built static-site files from the client, stores them in R2,
 * records the deployment in D1, and returns the public site URL.
 *
 * GET /api/projects/:id/deploy
 * Returns the list of deployments (newest-first, max 10).
 *
 * Body (POST): { files: Record<string, string> }
 *   keys   — paths relative to the build output root (e.g. "index.html")
 *   values — base64-encoded file content
 *
 * The public URL is: https://<PUBLIC_APP_URL>/site/<projectId>/
 */
import { type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { execute, newId, queryMany, queryOne } from '~/lib/db/client';
import { getPlanLimits } from '~/lib/planLimits';
import { getMonthlyUsage, incrementMonthlyUsage } from '~/lib/usage';
import { listProjectAssets } from '~/lib/media';
import { runAutonomousBuildFixes } from '~/lib/runtime/visual-autofix';

interface DeployRow {
  id: string;
  site_url: string;
  r2_prefix: string;
  created_at: string;
}

async function verifyOwner(env: Env, userId: string, projectId: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    env.DB,
    "SELECT id FROM projects WHERE id = ? AND owner_user_id = ? AND status != 'deleted'",
    projectId,
    userId,
  );
  return row !== null;
}

// ── GET — list deploys ────────────────────────────────────────────────────────

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  let user: { id: string; planTier?: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return new Response('missing id', { status: 400 });
  if (!(await verifyOwner(env, user.id, projectId))) return new Response('not found', { status: 404 });

  const deploys = await queryMany<DeployRow>(
    env.DB,
    'SELECT id, site_url, r2_prefix, created_at FROM project_deploys WHERE project_id = ? ORDER BY created_at DESC LIMIT 10',
    projectId,
  );

  return Response.json({ deploys });
}

// ── POST — create deploy ──────────────────────────────────────────────────────

export async function action({ request, params, context }: ActionFunctionArgs) {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });

  const env = context.cloudflare.env;

  let user: { id: string; planTier?: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return new Response('missing id', { status: 400 });
  if (!(await verifyOwner(env, user.id, projectId))) return new Response('not found', { status: 404 });

  const { files, visibility } = await request.json<{ files: Record<string, string>; visibility?: string }>();
  const siteVisibility = visibility === 'private' ? 'private' : 'public';

  const appUrl = (env as { PUBLIC_APP_URL?: string }).PUBLIC_APP_URL ?? 'https://novaarc.dev';
  const appOrigin = (() => {
    try {
      return new URL(appUrl).origin;
    } catch {
      return 'https://novaarc.dev';
    }
  })();

  // ── Plan: published sites cap + public-only for free tier ───────────────────
  const sub = await queryOne<{ tier: string }>(env.DB, `SELECT tier FROM subscriptions WHERE user_id = ?`, user.id);
  const effectiveTier = sub?.tier ?? user.planTier ?? 'free';
  const deployLimits = getPlanLimits(effectiveTier);

  // Monthly deployment cap (server-enforced).
  const monthUsage = await getMonthlyUsage(env.DB, user.id);
  if (
    deployLimits.deploymentsPerMonth !== null &&
    monthUsage.deployments_created >= deployLimits.deploymentsPerMonth
  ) {
    return new Response(
      JSON.stringify({
        error: `Your ${effectiveTier} plan allows up to ${deployLimits.deploymentsPerMonth} deployments per month. Upgrade to continue deploying.`,
      }),
      { status: 402, headers: { 'Content-Type': 'application/json' } },
    );
  }

  if (siteVisibility === 'private' && deployLimits.publishedSites !== null) {
    return new Response(
      JSON.stringify({ error: 'Private published sites require a Pro plan or higher.' }),
      { status: 402, headers: { 'Content-Type': 'application/json' } },
    );
  }

  if (deployLimits.publishedSites !== null) {
    // Only count against the cap if this is the first deploy for this project
    const existingDeploy = await queryOne<{ n: number }>(
      env.DB,
      `SELECT COUNT(*) as n FROM project_deploys WHERE project_id = ?`,
      projectId,
    );
    if ((existingDeploy?.n ?? 0) === 0) {
      const totalPublished = await queryOne<{ n: number }>(
        env.DB,
        `SELECT COUNT(DISTINCT pd.project_id) as n
         FROM project_deploys pd
         JOIN projects p ON p.id = pd.project_id
         WHERE p.owner_user_id = ? AND p.status != 'deleted'`,
        user.id,
      );
      if ((totalPublished?.n ?? 0) >= deployLimits.publishedSites) {
        return new Response(
          JSON.stringify({ error: `Your plan allows up to ${deployLimits.publishedSites} published sites. Upgrade to Pro for unlimited publishing.` }),
          { status: 402, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }
  }

  if (!files || typeof files !== 'object') {
    return new Response('missing files', { status: 400 });
  }

  const projectAssets = await listProjectAssets(env, projectId).catch(() => []);
  const validation = runAutonomousBuildFixes({
    base64Files: files,
    assets: projectAssets,
    appOrigin,
  });

  const fileEntries = Object.entries(validation.files);
  if (fileEntries.length === 0) return new Response('no files provided', { status: 400 });
  if (fileEntries.length > 2000) return new Response('too many files', { status: 400 });

  const deployId = newId('dep');
  // Stable storage prefix per project — rebuilds overwrite these keys so the
  // public URL never changes and always serves the latest successful build.
  const r2Prefix = `projects/${projectId}/site/current`;

  // Capture existing keys first so we can remove stale files after upload.
  const existingKeys = await listAllKeys(env.R2, `${r2Prefix}/`);
  const nextKeys = new Set<string>();

  // Upload non-HTML assets first, then HTML last.
  // This prevents broken windows where updated HTML references files that are
  // not uploaded yet: until the final HTML swap, old HTML keeps working.
  const orderedEntries = [...fileEntries].sort(([a], [b]) => {
    const aHtml = a.toLowerCase().endsWith('.html');
    const bHtml = b.toLowerCase().endsWith('.html');
    return Number(aHtml) - Number(bHtml);
  });

  // Upload all files to R2 (overwrite existing keys)
  await Promise.all(
    orderedEntries.map(async ([path, b64]) => {
      const key = `${r2Prefix}/${path.replace(/^\/+/, '')}`;
      nextKeys.add(key);

      let body: ArrayBuffer;
      try {
        const binary = atob(b64);
        const buf = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) buf[i] = binary.charCodeAt(i);
        body = buf.buffer;
      } catch {
        // If not valid base64, treat as plain text
        body = new TextEncoder().encode(b64);
      }

      const contentType = guessContentType(path);
      await env.R2.put(key, body, { httpMetadata: { contentType } });
    }),
  );

  // Delete files removed in the latest build output.
  const staleKeys = existingKeys.filter((k) => !nextKeys.has(k));
  if (staleKeys.length > 0) {
    await Promise.all(staleKeys.map((k) => env.R2.delete(k).catch(() => undefined)));
  }

  // Verify publish integrity before returning success.
  const indexKey = `${r2Prefix}/index.html`;
  const indexHead = await env.R2.head(indexKey);

  if (!indexHead) {
    return new Response(
      JSON.stringify({ error: `Publish failed: missing ${indexKey} after upload.` }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const siteUrl = `${appUrl}/site/${projectId}/`;

  const now = new Date().toISOString();

  await execute(
    env.DB,
    'INSERT INTO project_deploys (id, project_id, site_url, r2_prefix, created_at) VALUES (?, ?, ?, ?, ?)',
    deployId,
    projectId,
    siteUrl,
    r2Prefix,
    now,
  );

  await execute(
    env.DB,
    `INSERT INTO build_validation_logs (id, project_id, deploy_id, errors_found, errors_fixed, errors_remaining, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    newId('bvl'),
    projectId,
    deployId,
    validation.errorsFound,
    validation.errorsFixed,
    validation.errorsRemaining,
    JSON.stringify({ issues: validation.issues, notes: validation.buildNotes }),
  ).catch(() => undefined);

  // Persist visibility in KV so the site route can enforce it.
  // Use a 2-year TTL so it survives long after the session cache expires.
  await env.SESSIONS.put(`site_visibility:${projectId}`, siteVisibility, {
    expirationTtl: 60 * 60 * 24 * 365 * 2,
  });

  await incrementMonthlyUsage(env.DB, user.id, { deploymentsCreated: 1 });

  // ── Version history: snapshot the project's current source on every deploy ──
  // A deploy is a meaningful milestone, so it should always land in version
  // history. This is best-effort — it must never fail the deploy itself.
  try {
    const projRow = await queryOne<{ files_r2_key: string | null; files_json: string | null; messages_r2_key: string | null }>(
      env.DB,
      'SELECT files_r2_key, files_json, messages_r2_key FROM projects WHERE id = ?',
      projectId,
    );

    let sourceFiles: Record<string, string> | null = null;
    if (projRow?.files_r2_key) {
      const obj = await env.R2.get(projRow.files_r2_key);
      if (obj) sourceFiles = await obj.json<Record<string, string>>();
    } else if (projRow?.files_json) {
      sourceFiles = JSON.parse(projRow.files_json);
    }

    if (sourceFiles && Object.keys(sourceFiles).length > 0) {
      let messageCount = 0;
      if (projRow?.messages_r2_key) {
        const mObj = await env.R2.get(projRow.messages_r2_key);
        if (mObj) {
          const msgs = await mObj.json<unknown[]>();
          if (Array.isArray(msgs)) messageCount = msgs.length;
        }
      }

      const ckId = newId('ck');
      const ckKey = `projects/${projectId}/checkpoints/${ckId}/files.json`;
      await env.R2.put(ckKey, JSON.stringify(sourceFiles), {
        httpMetadata: { contentType: 'application/json' },
        customMetadata: { projectId, checkpointId: ckId, savedAt: now },
      });

      // Enforce the 20-checkpoint cap (delete the oldest R2 object too).
      const ckCount = await queryOne<{ cnt: number }>(
        env.DB,
        'SELECT COUNT(*) as cnt FROM project_checkpoints WHERE project_id = ?',
        projectId,
      );
      if ((ckCount?.cnt ?? 0) >= 20) {
        const oldest = await queryOne<{ id: string; r2_key: string }>(
          env.DB,
          'SELECT id, r2_key FROM project_checkpoints WHERE project_id = ? ORDER BY created_at ASC LIMIT 1',
          projectId,
        );
        if (oldest) {
          await env.R2.delete(oldest.r2_key).catch(() => undefined);
          await execute(env.DB, 'DELETE FROM project_checkpoints WHERE id = ?', oldest.id);
        }
      }

      await execute(
        env.DB,
        `INSERT INTO project_checkpoints (id, project_id, label, r2_key, message_count, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))`,
        ckId,
        projectId,
        `Deploy ${new Date().toLocaleString()}`,
        ckKey,
        messageCount,
      );
    }
  } catch (err) {
    console.error(`[Deploy] checkpoint snapshot failed for ${projectId} (non-fatal):`, err);
  }

  // Keep only recent deploy metadata rows. R2 files live under a stable prefix,
  // so there is no per-deploy blob tree to garbage-collect here.
  const old = await queryMany<{ id: string; r2_prefix: string }>(
    env.DB,
    'SELECT id, r2_prefix FROM project_deploys WHERE project_id = ? ORDER BY created_at DESC LIMIT -1 OFFSET 50',
    projectId,
  );

  if (old.length > 0) {
    await Promise.all(old.map((row) => execute(env.DB, 'DELETE FROM project_deploys WHERE id = ?', row.id)));
  }

  return Response.json({
    id: deployId,
    url: siteUrl,
    created_at: now,
    updated_at: now,
    visibility: siteVisibility,
    buildNotes: validation.buildNotes,
    validation: {
      errorsFound: validation.errorsFound,
      errorsFixed: validation.errorsFixed,
      errorsRemaining: validation.errorsRemaining,
    },
  });
}

async function listAllKeys(bucket: R2Bucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;

  while (true) {
    const listed = await bucket.list({ prefix, cursor });
    keys.push(...listed.objects.map((o) => o.key));

    if (!listed.truncated) {
      break;
    }

    cursor = listed.cursor;
  }

  return keys;
}

// ── Content type detection ────────────────────────────────────────────────────

function guessContentType(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    html: 'text/html; charset=utf-8',
    htm: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'application/javascript; charset=utf-8',
    mjs: 'application/javascript; charset=utf-8',
    json: 'application/json; charset=utf-8',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    ico: 'image/x-icon',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    txt: 'text/plain; charset=utf-8',
    xml: 'application/xml',
    pdf: 'application/pdf',
  };
  return map[ext] ?? 'application/octet-stream';
}
