/**
 * GET    /api/admin/content/:type/:id — get single article
 * PATCH  /api/admin/content/:type/:id — update article
 * DELETE /api/admin/content/:type/:id — archive (soft delete)
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, queryOne } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';

const VALID_TYPES = new Set(['blog', 'changelog', 'docs', 'case-studies']);

async function assertAdmin(request: Request, env: Env, requestId: string) {
  const ip = getClientIp(request);
  const user = await requireAuth(request, env, requestId);
  await requireAdmin(user, env.DB, requestId, ip);
  return user;
}

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  try {
    await assertAdmin(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { type, id } = params;
  if (!type || !VALID_TYPES.has(type) || !id) {
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }

  const row = await queryOne<Record<string, unknown>>(
    env.DB,
    `SELECT * FROM cms_articles WHERE id = ? AND type = ?`,
    id, type,
  );

  if (!row) {
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }

  return new Response(JSON.stringify(row), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  try {
    await assertAdmin(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { type, id } = params;
  if (!type || !VALID_TYPES.has(type) || !id) {
    return new Response('Not Found', { status: 404 });
  }

  // Archive (soft-delete)
  if (request.method === 'DELETE') {
    await execute(
      env.DB,
      `UPDATE cms_articles SET status = 'archived', updated_at = datetime('now') WHERE id = ? AND type = ?`,
      id, type,
    );
    return new Response(null, { status: 204 });
  }

  // Update
  if (request.method === 'PATCH' || request.method === 'POST') {
    const fd = await request.formData();
    const title = String(fd.get('title') ?? '').trim();
    const slug = String(fd.get('slug') ?? '').trim();
    const summary = String(fd.get('summary') ?? '').trim();
    const content = String(fd.get('content') ?? '').trim();
    const author = String(fd.get('author') ?? '').trim();
    const tags = String(fd.get('tags') ?? '').trim();
    const status = String(fd.get('status') ?? '').trim();
    const displayOrder = parseInt(String(fd.get('displayOrder') ?? '0'), 10);

    if (!title) {
      return new Response(JSON.stringify({ error: 'title is required' }), { status: 422, headers: { 'Content-Type': 'application/json' } });
    }
    if (status && !['draft', 'published', 'archived'].includes(status)) {
      return new Response(JSON.stringify({ error: 'Invalid status' }), { status: 422, headers: { 'Content-Type': 'application/json' } });
    }

    const publishedAt = status === 'published' ? new Date().toISOString() : null;

    await execute(
      env.DB,
      `UPDATE cms_articles
       SET title = ?, slug = ?, summary = ?, content = ?, author = ?, tags = ?,
           status = ?, display_order = ?,
           published_at = CASE WHEN ? IS NOT NULL THEN ? ELSE published_at END,
           updated_at = datetime('now')
       WHERE id = ? AND type = ?`,
      title, slug, summary, content, author, tags, status, displayOrder,
      publishedAt, publishedAt, id, type,
    );

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  return new Response('Method Not Allowed', { status: 405 });
}
