/**
 * GET  /api/projects/:id/data/:collection  — list records
 * POST /api/projects/:id/data/:collection  — create a record
 *
 * Provides an internal persistent backend for AI-generated apps
 * that use VITE_DATA_API_BASE instead of Supabase.
 *
 * Auth: session cookie required; project must belong to the user.
 * CORS: same-origin only (the preview runs under the same host via proxy).
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { errorResponse, execute, newId, queryMany, queryOne } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

async function verifyOwner(env: Env, userId: string, projectId: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    env.DB,
    "SELECT id FROM projects WHERE id = ? AND owner_user_id = ? AND status != 'deleted'",
    projectId,
    userId,
  );
  return row !== null;
}

function parseRecord(record: string): Record<string, unknown> {
  try { return JSON.parse(record) as Record<string, unknown>; }
  catch { return {}; }
}

// ── GET — list ────────────────────────────────────────────────────────────────

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id: projectId, collection } = params;
  if (!projectId || !collection) return errorResponse('missing_params', 'Missing id or collection', 400, requestId);
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(collection)) {
    return errorResponse('invalid_collection', 'Collection name must be alphanumeric/dash/underscore, max 64 chars', 400, requestId);
  }
  if (!(await verifyOwner(env, user.id, projectId))) {
    return errorResponse('not_found', 'Project not found', 404, requestId);
  }

  const rows = await queryMany<{ id: string; record: string; created_at: string; updated_at: string }>(
    env.DB,
    'SELECT id, record, created_at, updated_at FROM project_data WHERE project_id = ? AND collection = ? ORDER BY created_at DESC LIMIT 500',
    projectId,
    collection,
  );

  return Response.json({
    items: rows.map(({ id, record, created_at, updated_at }) => ({
      id,
      ...parseRecord(record),
      created_at,
      updated_at,
    })),
  });
}

// ── POST — create ─────────────────────────────────────────────────────────────

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST to create, or hit /:recordId for PUT/DELETE', 405, requestId);
  }

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id: projectId, collection } = params;
  if (!projectId || !collection) return errorResponse('missing_params', 'Missing id or collection', 400, requestId);
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(collection)) {
    return errorResponse('invalid_collection', 'Collection name must be alphanumeric/dash/underscore, max 64 chars', 400, requestId);
  }
  if (!(await verifyOwner(env, user.id, projectId))) {
    return errorResponse('not_found', 'Project not found', 404, requestId);
  }

  const body = await request.json<Record<string, unknown>>().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return errorResponse('invalid_body', 'Body must be a JSON object', 400, requestId);
  }

  const id = newId('pd');
  const record = JSON.stringify(body);

  await execute(
    env.DB,
    `INSERT INTO project_data (id, project_id, collection, record, created_at, updated_at)
     VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))`,
    id, projectId, collection, record,
  );

  return Response.json({ id, ...body, created_at: new Date().toISOString() }, { status: 201 });
}
