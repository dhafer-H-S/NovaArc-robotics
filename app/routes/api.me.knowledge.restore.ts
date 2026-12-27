/**
 * POST /api/me/knowledge/restore — restore a previous knowledge version
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, newId } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const body = await request.json<{ versionId: string }>().catch(() => null);
  if (!body?.versionId) {
    return errorResponse('invalid_payload', 'versionId required', 400, requestId);
  }

  const snapshot = await queryOne<{ content: string; version: number }>(
    env.DB,
    `SELECT content, version FROM knowledge_versions WHERE id = ? AND user_id = ?`,
    body.versionId, user.id,
  );
  if (!snapshot) {
    return errorResponse('not_found', 'Version not found', 404, requestId);
  }

  const current = await queryOne<{ knowledge_version: number; knowledge_text: string }>(
    env.DB,
    `SELECT knowledge_version, knowledge_text FROM user_settings WHERE user_id = ?`,
    user.id,
  );
  const currentVersion = current?.knowledge_version ?? 0;
  const newVersion = currentVersion + 1;

  await Promise.all([
    // Save current content as a snapshot before overwriting
    execute(
      env.DB,
      `INSERT INTO knowledge_versions (id, user_id, version, content, updated_by, created_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))`,
      newId('kv'), user.id, currentVersion, current?.knowledge_text ?? '', user.id,
    ),
    execute(
      env.DB,
      `INSERT INTO user_settings (user_id, knowledge_text, knowledge_version, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET
         knowledge_text = excluded.knowledge_text,
         knowledge_version = excluded.knowledge_version,
         updated_at = datetime('now')`,
      user.id, snapshot.content, newVersion,
    ),
  ]);

  return new Response(
    JSON.stringify({ restored: true, version: newVersion, restoredFromVersion: snapshot.version }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
