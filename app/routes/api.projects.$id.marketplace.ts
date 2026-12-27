/**
 * api.projects.$id.marketplace.ts
 * GET  — fetch existing marketplace listing for this project (user must own project)
 * POST — submit a new listing (user must own project, no duplicate)
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, jsonResponse, errorResponse, newId, queryOne } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

const VALID_CATEGORIES = new Set(['app', 'tool', 'template', 'plugin', 'other']);

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try { user = await requireAuth(request, env, requestId); }
  catch (r) { return r as Response; }

  const projectId = params.id ?? '';
  if (!projectId) return errorResponse('bad_request', 'Project ID is required.', 400, requestId);

  // Verify ownership
  const project = await queryOne<{ id: string }>(env.DB,
    `SELECT id FROM projects WHERE id = ? AND user_id = ?`, projectId, user.id);
  if (!project) return errorResponse('not_found', 'Project not found.', 404, requestId);

  const listing = await queryOne(env.DB,
    `SELECT id, name, description, category, tags, icon_url, demo_url, status, reject_reason, approved_at, created_at, updated_at
     FROM marketplace_listings WHERE project_id = ? AND user_id = ?`, projectId, user.id);

  return jsonResponse({ listing: listing ?? null });
}

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method !== 'POST') return errorResponse('method_not_allowed', 'Method not allowed.', 405, requestId);

  let user;
  try { user = await requireAuth(request, env, requestId); }
  catch (r) { return r as Response; }

  const projectId = params.id ?? '';
  if (!projectId) return errorResponse('bad_request', 'Project ID is required.', 400, requestId);

  // Verify ownership
  const project = await queryOne<{ id: string }>(env.DB,
    `SELECT id FROM projects WHERE id = ? AND user_id = ?`, projectId, user.id);
  if (!project) return errorResponse('not_found', 'Project not found or access denied.', 404, requestId);

  // Prevent duplicate submissions
  const existing = await queryOne<{ id: string }>(env.DB,
    `SELECT id FROM marketplace_listings WHERE project_id = ? AND status NOT IN ('rejected', 'withdrawn')`, projectId);
  if (existing) return errorResponse('conflict', 'A listing for this project is already pending or approved.', 409, requestId);

  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; }
  catch { return errorResponse('bad_request', 'Invalid JSON body.', 400, requestId); }

  const name = String(body.name ?? '').trim().slice(0, 100);
  const description = String(body.description ?? '').trim().slice(0, 2000);
  const category = String(body.category ?? 'app').trim();
  const tags = String(body.tags ?? '').trim().slice(0, 200);
  const icon_url = body.icon_url ? String(body.icon_url).trim().slice(0, 500) : null;
  const demo_url = body.demo_url ? String(body.demo_url).trim().slice(0, 500) : null;

  if (!name) return errorResponse('bad_request', 'Name is required.', 400, requestId);
  if (!description) return errorResponse('bad_request', 'Description is required.', 400, requestId);
  if (!VALID_CATEGORIES.has(category)) return errorResponse('bad_request', 'Invalid category.', 400, requestId);

  // Validate URLs if provided
  if (icon_url) {
    try { new URL(icon_url); } catch { return errorResponse('bad_request', 'icon_url must be a valid URL.', 400, requestId); }
  }
  if (demo_url) {
    try { new URL(demo_url); } catch { return errorResponse('bad_request', 'demo_url must be a valid URL.', 400, requestId); }
  }

  const id = newId('mkt');
  const now = new Date().toISOString();
  await execute(env.DB,
    `INSERT INTO marketplace_listings (id, project_id, user_id, name, description, category, tags, icon_url, demo_url, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    id, projectId, user.id, name, description, category, tags, icon_url, demo_url, now, now);

  return jsonResponse({ id, status: 'pending' }, 201);
}
