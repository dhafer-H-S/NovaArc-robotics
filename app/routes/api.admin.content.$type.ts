/**
 * GET  /api/admin/content/:type  — list articles for a content type
 * POST /api/admin/content/:type  — create a new article
 *
 * :type must be one of: blog | changelog | docs | case-studies
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, newId, queryMany } from '~/lib/db/client';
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

  const type = params.type;
  if (!type || !VALID_TYPES.has(type)) {
    return new Response(JSON.stringify({ error: 'Invalid content type' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  const url = new URL(request.url);
  const includeArchived = url.searchParams.get('archived') === '1';

  const rows = await queryMany<{
    id: string;
    title: string;
    slug: string;
    summary: string;
    author: string;
    tags: string;
    status: string;
    display_order: number;
    published_at: string | null;
    created_at: string;
    updated_at: string;
  }>(
    env.DB,
    `SELECT id, title, slug, summary, author, tags, status, display_order, published_at, created_at, updated_at
     FROM cms_articles
     WHERE type = ?${includeArchived ? '' : " AND status != 'archived'"}
     ORDER BY display_order DESC, created_at DESC`,
    type,
  );

  return new Response(JSON.stringify({ articles: rows }), {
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

  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const type = params.type;
  if (!type || !VALID_TYPES.has(type)) {
    return new Response(JSON.stringify({ error: 'Invalid content type' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  const fd = await request.formData();
  const title = String(fd.get('title') ?? '').trim();
  const slug = String(fd.get('slug') ?? '').trim() || slugify(title);
  const summary = String(fd.get('summary') ?? '').trim();
  const content = String(fd.get('content') ?? '').trim();
  const author = String(fd.get('author') ?? '').trim();
  const tags = String(fd.get('tags') ?? '').trim();
  const status = String(fd.get('status') ?? 'draft').trim();

  if (!title) {
    return new Response(JSON.stringify({ error: 'title is required' }), { status: 422, headers: { 'Content-Type': 'application/json' } });
  }
  if (!['draft', 'published', 'archived'].includes(status)) {
    return new Response(JSON.stringify({ error: 'Invalid status' }), { status: 422, headers: { 'Content-Type': 'application/json' } });
  }

  const id = newId('art');
  const now = new Date().toISOString();
  const publishedAt = status === 'published' ? now : null;

  await execute(
    env.DB,
    `INSERT INTO cms_articles (id, type, title, slug, summary, content, author, tags, status, published_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, type, title, slug, summary, content, author, tags, status, publishedAt, now, now,
  );

  return new Response(JSON.stringify({ id, title, slug, status }), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  });
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
}
