/**
 * api.admin.content.careers.ts
 *
 * Admin-only REST handler for managing career job postings stored in D1.
 *
 * Creates the `cms_jobs` table on first use if it does not exist.
 *
 * Supported actions (via FormData `intent`):
 *   GET  /api/admin/content/careers          — list all jobs
 *   POST intent=create                        — insert a new job
 *   POST intent=update                        — update an existing job
 *   POST intent=delete                        — soft-delete (status='archived') a job
 *   POST intent=toggle                        — flip is_active flag
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, newId, queryMany, queryOne } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';

// ── Bootstrap ─────────────────────────────────────────────────────────────────

async function ensureTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS cms_jobs (
        id              TEXT PRIMARY KEY,
        title           TEXT NOT NULL,
        department      TEXT NOT NULL,
        location        TEXT NOT NULL DEFAULT 'Remote',
        employment_type TEXT NOT NULL DEFAULT 'full-time',
        description     TEXT NOT NULL DEFAULT '',
        apply_url       TEXT NOT NULL DEFAULT '',
        is_active       INTEGER NOT NULL DEFAULT 1,
        display_order   INTEGER NOT NULL DEFAULT 0,
        created_at      TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
    )
    .run();
}

// ── Auth helper ───────────────────────────────────────────────────────────────

async function assertAdmin(request: Request, env: Env, requestId: string): Promise<void> {
  const ip = getClientIp(request);
  const user = await requireAuth(request, env, requestId);
  await requireAdmin(user, env.DB, requestId, ip);
}

// ── Loader — GET list ─────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  try {
    await assertAdmin(request, env, requestId);
  } catch (r) {
    if (r instanceof Response) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: r.status === 401 ? 401 : 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw r;
  }

  await ensureTable(env.DB);

  const url = new URL(request.url);
  const includeArchived = url.searchParams.get('archived') === '1';

  const jobs = await queryMany<{
    id: string;
    title: string;
    department: string;
    location: string;
    employment_type: string;
    description: string;
    apply_url: string;
    is_active: number;
    display_order: number;
    created_at: string;
    updated_at: string;
  }>(
    env.DB,
    `SELECT id, title, department, location, employment_type, description,
            apply_url, is_active, display_order, created_at, updated_at
     FROM cms_jobs
     ${includeArchived ? '' : "WHERE is_active != -1"}
     ORDER BY display_order ASC, created_at DESC`,
  );

  return new Response(JSON.stringify({ jobs }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

// ── Action — mutations ────────────────────────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  try {
    await assertAdmin(request, env, requestId);
  } catch (r) {
    if (r instanceof Response) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: r.status === 401 ? 401 : 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw r;
  }

  await ensureTable(env.DB);

  const formData = await request.formData();
  const intent = String(formData.get('intent') ?? '');

  // ── CREATE ────────────────────────────────────────────────────
  if (intent === 'create') {
    const title = String(formData.get('title') ?? '').trim();
    const department = String(formData.get('department') ?? '').trim();
    const location = String(formData.get('location') ?? 'Remote').trim();
    const employmentType = String(formData.get('employmentType') ?? 'full-time').trim();
    const description = String(formData.get('description') ?? '').trim();
    const applyUrl = String(formData.get('applyUrl') ?? '').trim();

    if (!title || !department) {
      return new Response(JSON.stringify({ error: 'title and department are required' }), {
        status: 400, headers: { 'Content-Type': 'application/json' },
      });
    }

    const id = newId('job');
    await execute(
      env.DB,
      `INSERT INTO cms_jobs (id, title, department, location, employment_type, description, apply_url)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id, title, department, location, employmentType, description, applyUrl,
    );

    const job = await queryOne(env.DB, `SELECT * FROM cms_jobs WHERE id = ?`, id);
    return new Response(JSON.stringify({ job }), {
      status: 201, headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── UPDATE ────────────────────────────────────────────────────
  if (intent === 'update') {
    const id = String(formData.get('id') ?? '').trim();
    const title = String(formData.get('title') ?? '').trim();
    const department = String(formData.get('department') ?? '').trim();
    const location = String(formData.get('location') ?? 'Remote').trim();
    const employmentType = String(formData.get('employmentType') ?? 'full-time').trim();
    const description = String(formData.get('description') ?? '').trim();
    const applyUrl = String(formData.get('applyUrl') ?? '').trim();
    const displayOrder = parseInt(String(formData.get('displayOrder') ?? '0'), 10);

    if (!id || !title || !department) {
      return new Response(JSON.stringify({ error: 'id, title and department are required' }), {
        status: 400, headers: { 'Content-Type': 'application/json' },
      });
    }

    await execute(
      env.DB,
      `UPDATE cms_jobs
       SET title = ?, department = ?, location = ?, employment_type = ?,
           description = ?, apply_url = ?, display_order = ?, updated_at = datetime('now')
       WHERE id = ?`,
      title, department, location, employmentType, description, applyUrl, displayOrder, id,
    );

    const job = await queryOne(env.DB, `SELECT * FROM cms_jobs WHERE id = ?`, id);
    return new Response(JSON.stringify({ job }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── TOGGLE active ─────────────────────────────────────────────
  if (intent === 'toggle') {
    const id = String(formData.get('id') ?? '').trim();
    if (!id) {
      return new Response(JSON.stringify({ error: 'id is required' }), {
        status: 400, headers: { 'Content-Type': 'application/json' },
      });
    }

    await execute(
      env.DB,
      `UPDATE cms_jobs
       SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END,
           updated_at = datetime('now')
       WHERE id = ?`,
      id,
    );

    const job = await queryOne(env.DB, `SELECT * FROM cms_jobs WHERE id = ?`, id);
    return new Response(JSON.stringify({ job }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  // ── DELETE (archive) ──────────────────────────────────────────
  if (intent === 'delete') {
    const id = String(formData.get('id') ?? '').trim();
    if (!id) {
      return new Response(JSON.stringify({ error: 'id is required' }), {
        status: 400, headers: { 'Content-Type': 'application/json' },
      });
    }

    await execute(
      env.DB,
      `UPDATE cms_jobs SET is_active = -1, updated_at = datetime('now') WHERE id = ?`,
      id,
    );

    return new Response(JSON.stringify({ ok: true }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  return new Response(JSON.stringify({ error: `Unknown intent: ${intent}` }), {
    status: 400, headers: { 'Content-Type': 'application/json' },
  });
}
