/**
 * GET    /api/projects/:id/data/:collection/:recordId  — read one record
 * PUT    /api/projects/:id/data/:collection/:recordId  — replace record
 * DELETE /api/projects/:id/data/:collection/:recordId  — delete record
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { errorResponse, execute, queryOne } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

interface ProjectDataRow {
  id: string;
  project_id: string;
  collection: string;
  record: string;
  created_at: string;
  updated_at: string;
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

function parseRecord(record: string): Record<string, unknown> {
  try { return JSON.parse(record) as Record<string, unknown>; }
  catch { return {}; }
}

// ── GET — read one ─────────────────────────────────────────────────────────────

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id: projectId, collection, recordId } = params;
  if (!projectId || !collection || !recordId) {
    return errorResponse('missing_params', 'Missing id, collection, or recordId', 400, requestId);
  }
  if (!(await verifyOwner(env, user.id, projectId))) {
    return errorResponse('not_found', 'Project not found', 404, requestId);
  }

  const row = await queryOne<ProjectDataRow>(
    env.DB,
    'SELECT id, record, created_at, updated_at FROM project_data WHERE id = ? AND project_id = ? AND collection = ?',
    recordId, projectId, collection,
  );
  if (!row) return errorResponse('not_found', 'Record not found', 404, requestId);

  return Response.json({ id: row.id, ...parseRecord(row.record), created_at: row.created_at, updated_at: row.updated_at });
}

// ── PUT / DELETE ──────────────────────────────────────────────────────────────

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user: { id: string };
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id: projectId, collection, recordId } = params;
  if (!projectId || !collection || !recordId) {
    return errorResponse('missing_params', 'Missing id, collection, or recordId', 400, requestId);
  }
  if (!(await verifyOwner(env, user.id, projectId))) {
    return errorResponse('not_found', 'Project not found', 404, requestId);
  }

  // Verify the record exists
  const existing = await queryOne<ProjectDataRow>(
    env.DB,
    'SELECT id, record, created_at FROM project_data WHERE id = ? AND project_id = ? AND collection = ?',
    recordId, projectId, collection,
  );
  if (!existing) return errorResponse('not_found', 'Record not found', 404, requestId);

  if (request.method === 'DELETE') {
    await execute(env.DB, 'DELETE FROM project_data WHERE id = ?', recordId);
    return new Response(null, { status: 204 });
  }

  if (request.method === 'PUT' || request.method === 'PATCH') {
    const body = await request.json<Record<string, unknown>>().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return errorResponse('invalid_body', 'Body must be a JSON object', 400, requestId);
    }
    const newRecord = JSON.stringify(body);
    await execute(
      env.DB,
      "UPDATE project_data SET record = ?, updated_at = datetime('now') WHERE id = ?",
      newRecord, recordId,
    );
    return Response.json({ id: recordId, ...body, created_at: existing.created_at, updated_at: new Date().toISOString() });
  }

  return errorResponse('method_not_allowed', 'Use GET, PUT, PATCH, or DELETE', 405, requestId);
}
