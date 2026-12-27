/**
 * /api/project/:projectId/files
 *
 * GET  — load saved file snapshot + message history (public, project must exist)
 * POST — save file snapshot + message history (auth-gated, must own project)
 *
 * Storage: Cloudflare R2 (no size cap). The D1 `projects` row stores only lightweight
 * R2 object key pointers (`files_r2_key`, `messages_r2_key`).
 */
import { json, type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { verifyAssetUsageInProjectFiles } from '~/lib/media';
import { validateBuildOutput } from '~/lib/build-validator';

/** R2 object key for a project's file snapshot */
const r2Key = (projectId: string) => `projects/${projectId}/files.json`;
/** R2 object key for a project's message history */
const r2MsgKey = (projectId: string) => `projects/${projectId}/messages.json`;

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.projectId;

  if (!projectId || !/^[\w-]{1,128}$/.test(projectId)) {
    return json({ error: 'invalid projectId' }, { status: 400 });
  }

  try {
    const row = await env.DB
      .prepare('SELECT files_r2_key, files_json, messages_r2_key, title FROM projects WHERE id = ? LIMIT 1')
      .bind(projectId)
      .first<{ files_r2_key: string | null; files_json: string | null; messages_r2_key: string | null; title: string }>();

    if (!row) {
      return json({ error: 'not found' }, { status: 404 });
    }

    // Fetch files (primary: R2, fallback: D1 blob for legacy rows)
    let files: Record<string, string> | null = null;
    if (row.files_r2_key) {
      const obj = await env.R2.get(row.files_r2_key);
      if (obj) files = await obj.json<Record<string, string>>();
    } else if (row.files_json) {
      files = JSON.parse(row.files_json);
    }

    // Fetch message history from R2
    let messages: unknown[] | null = null;
    if (row.messages_r2_key) {
      const obj = await env.R2.get(row.messages_r2_key);
      if (obj) messages = await obj.json<unknown[]>();
    }

    return json({ files, messages, description: row.title ?? null });
  } catch (err) {
    // Surface the real cause (e.g. a schema mismatch) instead of an opaque 500.
    console.error(`[project/files][GET] failed to load project ${projectId}:`, err);
    return json(
      { error: 'load_failed', detail: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}

export async function action({ request, params, context }: ActionFunctionArgs) {
  if (request.method !== 'POST') {
    return json({ error: 'Method not allowed' }, { status: 405 });
  }

  const env = context.cloudflare.env;
  const projectId = params.projectId;

  if (!projectId || !/^[\w-]{1,128}$/.test(projectId)) {
    return json({ error: 'invalid projectId' }, { status: 400 });
  }

  // Auth check
  let user: { id: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  // Verify ownership
  const project = await env.DB
    .prepare('SELECT id FROM projects WHERE id = ? AND owner_user_id = ? LIMIT 1')
    .bind(projectId, user.id)
    .first<{ id: string }>();

  if (!project) {
    return json({ error: 'not found' }, { status: 404 });
  }

  let body: { files?: Record<string, string>; messages?: unknown[] };
  try {
    body = await request.json<{ files?: Record<string, string>; messages?: unknown[] }>();
  } catch {
    return json({ error: 'invalid JSON' }, { status: 400 });
  }

  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  let newFilesKey: string | null = null;
  let newMsgKey: string | null = null;

  try {
    // Save files + messages to R2. These are independent objects, so run the
    // puts in parallel — sequential awaits on large generated projects (several
    // MB each) add up and can push the request past Cloudflare's origin timeout
    // (observed as 524s / "Save failed"). Parallelising roughly halves wall time.
    const r2Puts: Promise<unknown>[] = [];

    if (body.files && typeof body.files === 'object') {
      newFilesKey = r2Key(projectId);
      r2Puts.push(
        env.R2.put(newFilesKey, JSON.stringify(body.files), {
          httpMetadata: { contentType: 'application/json' },
          customMetadata: { projectId, savedAt: new Date().toISOString() },
        }),
      );
    }

    if (body.messages && Array.isArray(body.messages) && body.messages.length > 0) {
      newMsgKey = r2MsgKey(projectId);
      r2Puts.push(
        env.R2.put(newMsgKey, JSON.stringify(body.messages), {
          httpMetadata: { contentType: 'application/json' },
          customMetadata: { projectId, savedAt: new Date().toISOString() },
        }),
      );
    }

    if (r2Puts.length > 0) {
      await Promise.all(r2Puts);
    }

    // Build a combined D1 UPDATE for whichever columns changed
    if (newFilesKey && newMsgKey) {
      await env.DB
        .prepare('UPDATE projects SET files_r2_key = ?, files_json = NULL, messages_r2_key = ?, updated_at = ? WHERE id = ?')
        .bind(newFilesKey, newMsgKey, now, projectId)
        .run();
    } else if (newFilesKey) {
      await env.DB
        .prepare('UPDATE projects SET files_r2_key = ?, files_json = NULL, updated_at = ? WHERE id = ?')
        .bind(newFilesKey, now, projectId)
        .run();
    } else if (newMsgKey) {
      await env.DB
        .prepare('UPDATE projects SET messages_r2_key = ?, updated_at = ? WHERE id = ?')
        .bind(newMsgKey, now, projectId)
        .run();
    }
  } catch (err) {
    // Log the full error server-side so a failing save is diagnosable rather
    // than surfacing only as a "Save failed" badge with no root cause.
    console.error(`[project/files][POST] failed to save project ${projectId}:`, err);
    return json(
      { error: 'save_failed', detail: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }

  // Zero-waste loop: verify which generated/stock assets the saved build actually
  // uses, mark usage_status, and log build_metrics. Best-effort, off the response path.
  if (body.files && typeof body.files === 'object') {
    const filesForVerify = body.files;
    context.cloudflare.ctx.waitUntil(
      Promise.allSettled([
        verifyAssetUsageInProjectFiles(env, projectId, filesForVerify),
        // Validate index.html for blank-screen patterns and log issues.
        (async () => {
          const html = filesForVerify['index.html'] ?? filesForVerify['/index.html'] ?? '';
          if (html && html.trim().length > 0) {
            const validation = validateBuildOutput(html, 'website', { visual: [], audio: [] });
            if (validation.blockers.length > 0) {
              console.warn(
                `[files-save] project=${projectId} index.html has ${validation.blockers.length} blocker(s) (score=${validation.score}): ${validation.blockers.join('; ')}`,
              );
            } else if (validation.issues.length > 0) {
              console.info(
                `[files-save] project=${projectId} index.html validation score=${validation.score} issues=${validation.issues.length}`,
              );
            }
          }
        })(),
      ]).then(() => undefined),
    );
  }

  return json({ ok: true });
}
