/**
 * GET /api/me/knowledge          — read knowledge text + current version
 * PUT /api/me/knowledge          — full replace with optimistic concurrency
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, newId } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const row = await queryOne<{
    knowledge_text: string;
    knowledge_version: number;
    updated_at: string;
  }>(
    env.DB,
    `SELECT knowledge_text, knowledge_version, updated_at FROM user_settings WHERE user_id = ?`,
    user.id,
  );

  return new Response(
    JSON.stringify({
      instructionText: row?.knowledge_text ?? '',
      version: row?.knowledge_version ?? 0,
      updatedAt: row?.updated_at ?? null,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'PUT') {
    return errorResponse('method_not_allowed', 'Use PUT to replace knowledge', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const body = await request.json<{ instructionText: string; baseVersion: number }>().catch(() => null);
  if (!body || typeof body.instructionText !== 'string') {
    return errorResponse('invalid_payload', 'instructionText (string) required', 400, requestId);
  }
  if (typeof body.baseVersion !== 'number') {
    return errorResponse('invalid_payload', 'baseVersion (number) required for concurrency check', 400, requestId);
  }
  if (body.instructionText.length > 10_000) {
    return errorResponse('validation_error', 'instructionText must be ≤ 10,000 characters', 400, requestId);
  }

  // Optimistic concurrency check
  const current = await queryOne<{ knowledge_version: number; knowledge_text: string }>(
    env.DB,
    `SELECT knowledge_version, knowledge_text FROM user_settings WHERE user_id = ?`,
    user.id,
  );
  const currentVersion = current?.knowledge_version ?? 0;

  if (body.baseVersion !== currentVersion) {
    return new Response(
      JSON.stringify({
        error: {
          code: 'version_conflict',
          message: 'Knowledge was updated since you last loaded it. Reload and try again.',
          currentVersion,
          requestId,
        },
      }),
      { status: 409, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const newVersion = currentVersion + 1;

  await Promise.all([
    // Save current content as version snapshot before overwriting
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
      user.id, body.instructionText, newVersion,
    ),
  ]);

  return new Response(JSON.stringify({ saved: true, version: newVersion }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
