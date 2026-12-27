/**
 * admin.content.careers.tsx — Admin page for managing career job postings.
 *
 * Protected: admin only.
 * Features:
 *  - List all jobs (active + archived toggle)
 *  - Create new job (inline form)
 *  - Edit existing job (inline expand)
 *  - Toggle active/inactive
 *  - Archive (soft delete)
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, Link, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { useState } from 'react';
import { nanoid } from 'nanoid';
import { execute, newId, queryMany } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';

// ── Types ─────────────────────────────────────────────────────────────────────

interface Job {
  id: string;
  title: string;
  department: string;
  location: string;
  employment_type: string;
  description: string;
  apply_url: string;
  is_active: number; // 1=active, 0=inactive, -1=archived
  display_order: number;
  created_at: string;
  updated_at: string;
}

interface LoaderData {
  admin: { email: string };
  jobs: Job[];
}

type ActionData = { ok: true; intent: string } | { error: string; intent?: string };

// ── Bootstrap helper ──────────────────────────────────────────────────────────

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

async function assertAdmin(
  request: Request,
  env: Env,
  requestId: string,
): Promise<{ id: string; email: string; displayName: string }> {
  const ip = getClientIp(request);
  const user = await requireAuth(request, env, requestId);
  await requireAdmin(user, env.DB, requestId, ip);
  return user;
}

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs): Promise<LoaderData | Response> {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await assertAdmin(request, env, requestId);
  } catch (r) {
    if (r instanceof Response) {
      return r.status === 401
        ? new Response(null, { status: 302, headers: { Location: '/login' } }) as any
        : (r as any);
    }
    throw r;
  }

  await ensureTable(env.DB);

  const url = new URL(request.url);
  const showArchived = url.searchParams.get('archived') === '1';

  const jobs = await queryMany<Job>(
    env.DB,
    `SELECT id, title, department, location, employment_type, description,
            apply_url, is_active, display_order, created_at, updated_at
     FROM cms_jobs
     ${showArchived ? '' : 'WHERE is_active != -1'}
     ORDER BY display_order ASC, created_at DESC`,
  );

  return { admin: { email: user.email }, jobs };
}

// ── Action ────────────────────────────────────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs): Promise<ActionData | Response> {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  try {
    await assertAdmin(request, env, requestId);
  } catch (r) {
    if (r instanceof Response) {
      return r.status === 401
        ? new Response(null, { status: 302, headers: { Location: '/login' } }) as any
        : (r as any);
    }
    throw r;
  }

  await ensureTable(env.DB);

  const formData = await request.formData();
  const intent = String(formData.get('intent') ?? '');

  try {
    if (intent === 'create') {
      const title = String(formData.get('title') ?? '').trim();
      const department = String(formData.get('department') ?? '').trim();
      const location = String(formData.get('location') ?? 'Remote').trim();
      const employmentType = String(formData.get('employmentType') ?? 'full-time').trim();
      const description = String(formData.get('description') ?? '').trim();
      const applyUrl = String(formData.get('applyUrl') ?? '').trim();

      if (!title || !department) {
        return { error: 'Title and department are required.', intent };
      }

      const id = newId('job');
      await execute(
        env.DB,
        `INSERT INTO cms_jobs (id, title, department, location, employment_type, description, apply_url)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        id, title, department, location, employmentType, description, applyUrl,
      );
      return { ok: true, intent };
    }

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
        return { error: 'ID, title and department are required.', intent };
      }

      await execute(
        env.DB,
        `UPDATE cms_jobs
         SET title = ?, department = ?, location = ?, employment_type = ?,
             description = ?, apply_url = ?, display_order = ?, updated_at = datetime('now')
         WHERE id = ?`,
        title, department, location, employmentType, description, applyUrl, displayOrder, id,
      );
      return { ok: true, intent };
    }

    if (intent === 'toggle') {
      const id = String(formData.get('id') ?? '').trim();
      if (!id) return { error: 'Job ID is required.', intent };

      await execute(
        env.DB,
        `UPDATE cms_jobs
         SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END,
             updated_at = datetime('now')
         WHERE id = ?`,
        id,
      );
      return { ok: true, intent };
    }

    if (intent === 'delete') {
      const id = String(formData.get('id') ?? '').trim();
      if (!id) return { error: 'Job ID is required.', intent };

      await execute(
        env.DB,
        `UPDATE cms_jobs SET is_active = -1, updated_at = datetime('now') WHERE id = ?`,
        id,
      );
      return { ok: true, intent };
    }

    return { error: `Unknown intent: ${intent}`, intent };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return { error: msg, intent };
  }
}

// ── Components ────────────────────────────────────────────────────────────────

const DEPARTMENTS = [
  'Engineering', 'Product', 'Design', 'Marketing', 'Sales',
  'Customer Experience', 'Operations', 'Finance', 'Legal',
];

const EMPLOYMENT_TYPES = ['full-time', 'part-time', 'contract', 'internship'];

function JobForm({
  job,
  intent,
  onCancel,
}: {
  job?: Job;
  intent: 'create' | 'update';
  onCancel: () => void;
}) {
  const navigation = useNavigation();
  const submitting = navigation.state === 'submitting';

  return (
    <Form method="post" className="space-y-4">
      <input type="hidden" name="intent" value={intent} />
      {job && <input type="hidden" name="id" value={job.id} />}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
            Job title *
          </label>
          <input
            type="text"
            name="title"
            defaultValue={job?.title ?? ''}
            required
            placeholder="Senior Full-Stack Engineer"
            className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent-500 transition-colors"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
            Department *
          </label>
          <select
            name="department"
            defaultValue={job?.department ?? ''}
            required
            className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent-500 transition-colors"
          >
            <option value="">Select department</option>
            {DEPARTMENTS.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
            Location
          </label>
          <input
            type="text"
            name="location"
            defaultValue={job?.location ?? 'Remote'}
            placeholder="Remote, New York, London…"
            className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent-500 transition-colors"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
            Employment type
          </label>
          <select
            name="employmentType"
            defaultValue={job?.employment_type ?? 'full-time'}
            className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent-500 transition-colors"
          >
            {EMPLOYMENT_TYPES.map((t) => (
              <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>
            ))}
          </select>
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
            Apply URL
          </label>
          <input
            type="url"
            name="applyUrl"
            defaultValue={job?.apply_url ?? ''}
            placeholder="https://jobs.example.com/role/..."
            className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent-500 transition-colors"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
            Description / responsibilities
          </label>
          <textarea
            name="description"
            defaultValue={job?.description ?? ''}
            rows={5}
            placeholder="Describe the role, responsibilities, and requirements..."
            className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent-500 transition-colors resize-y"
          />
        </div>

        {job && (
          <div>
            <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
              Display order
            </label>
            <input
              type="number"
              name="displayOrder"
              defaultValue={job.display_order}
              min={0}
              className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent-500 transition-colors"
            />
          </div>
        )}
      </div>

      <div className="flex items-center gap-3 pt-2">
        <button
          type="submit"
          disabled={submitting}
          className="px-4 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-sm font-medium transition-colors disabled:opacity-50"
        >
          {submitting
            ? 'Saving…'
            : intent === 'create'
            ? 'Post job'
            : 'Save changes'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary text-sm font-medium hover:bg-novaArc-elements-background-depth-3 transition-colors"
        >
          Cancel
        </button>
      </div>
    </Form>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function AdminContentCareers() {
  const { admin, jobs } = useLoaderData<typeof loader>() as LoaderData;
  const actionData = useActionData<typeof action>() as ActionData | undefined;
  const navigation = useNavigation();

  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const activeJobs = jobs.filter((j) => j.is_active === 1);
  const inactiveJobs = jobs.filter((j) => j.is_active === 0);

  const succeeded = actionData && 'ok' in actionData;
  const error = actionData && 'error' in actionData ? actionData.error : null;

  // Auto-close create form on success
  if (succeeded && showCreate && (actionData as any).intent === 'create') {
    setShowCreate(false);
  }

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      {/* Header */}
      <header className="border-b border-novaArc-elements-borderColor px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link to="/admin" className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary text-sm transition-colors">
            ← Admin
          </Link>
          <span className="text-novaArc-elements-borderColor">/</span>
          <Link to="/admin/content" className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary text-sm transition-colors">
            Content
          </Link>
          <span className="text-novaArc-elements-borderColor">/</span>
          <span className="text-sm font-semibold">Careers</span>
        </div>
        <div className="flex items-center gap-3 text-sm text-novaArc-elements-textSecondary">
          <a href="/careers" target="_blank" rel="noopener noreferrer" className="hover:text-novaArc-elements-textPrimary transition-colors">
            Preview /careers ↗
          </a>
          <span>{admin.email}</span>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8 space-y-8">
        {/* Title + actions */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Career Postings</h1>
            <p className="text-novaArc-elements-textSecondary text-sm mt-1">
              Manage job listings displayed on the public{' '}
              <a href="/careers" target="_blank" rel="noopener noreferrer" className="text-accent-500 hover:underline">
                /careers
              </a>{' '}
              page.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setShowCreate(true);
              setEditingId(null);
            }}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-sm font-medium transition-colors"
          >
            + Post new job
          </button>
        </div>

        {/* Error / success toast */}
        {error && (
          <div className="rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 px-4 py-3 text-sm">
            {error}
          </div>
        )}
        {succeeded && navigation.state === 'idle' && (
          <div className="rounded-lg bg-green-500/10 border border-green-500/30 text-green-400 px-4 py-3 text-sm">
            Changes saved successfully.
          </div>
        )}

        {/* Create form */}
        {showCreate && (
          <section className="rounded-xl border border-accent-500/40 bg-novaArc-elements-background-depth-2 p-6">
            <h2 className="text-base font-semibold mb-4">Post new job</h2>
            <JobForm intent="create" onCancel={() => setShowCreate(false)} />
          </section>
        )}

        {/* Stats */}
        <div className="grid grid-cols-3 gap-4">
          {[
            { label: 'Total postings', value: jobs.length },
            { label: 'Active / visible', value: activeJobs.length },
            { label: 'Hidden / inactive', value: inactiveJobs.length },
          ].map(({ label, value }) => (
            <div
              key={label}
              className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-5 py-4"
            >
              <p className="text-2xl font-bold text-novaArc-elements-textPrimary">{value}</p>
              <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">{label}</p>
            </div>
          ))}
        </div>

        {/* Job list */}
        <section>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-novaArc-elements-textSecondary mb-4">
            All postings ({jobs.length})
          </h2>

          {jobs.length === 0 ? (
            <div className="text-center py-16 text-novaArc-elements-textSecondary">
              <p className="text-4xl mb-3">📋</p>
              <p className="font-medium">No jobs posted yet</p>
              <p className="text-sm mt-1">Click "Post new job" to get started.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {jobs.map((job) => {
                const isEditing = editingId === job.id;
                const isArchived = job.is_active === -1;
                const isActive = job.is_active === 1;

                return (
                  <div
                    key={job.id}
                    className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-hidden"
                    style={isArchived ? { opacity: 0.5 } : {}}
                  >
                    {/* Row header */}
                    <div className="flex items-center justify-between px-5 py-4 gap-4">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-novaArc-elements-textPrimary text-sm truncate">
                            {job.title}
                          </p>
                          {isArchived ? (
                            <span className="text-xs bg-red-500/10 text-red-400 px-2 py-0.5 rounded-full flex-shrink-0">
                              Archived
                            </span>
                          ) : isActive ? (
                            <span className="text-xs bg-green-500/10 text-green-400 px-2 py-0.5 rounded-full flex-shrink-0">
                              Live
                            </span>
                          ) : (
                            <span className="text-xs bg-yellow-500/10 text-yellow-400 px-2 py-0.5 rounded-full flex-shrink-0">
                              Hidden
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">
                          {job.department} · {job.location} · {job.employment_type}
                        </p>
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-2 flex-shrink-0">
                        {!isArchived && (
                          <>
                            <Form method="post">
                              <input type="hidden" name="intent" value="toggle" />
                              <input type="hidden" name="id" value={job.id} />
                              <button
                                type="submit"
                                className="text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary border border-novaArc-elements-borderColor hover:border-novaArc-elements-textSecondary px-3 py-1.5 rounded-lg transition-colors"
                              >
                                {isActive ? 'Hide' : 'Publish'}
                              </button>
                            </Form>
                            <button
                              type="button"
                              onClick={() => setEditingId(isEditing ? null : job.id)}
                              className="text-xs text-accent-500 hover:text-accent-400 border border-accent-500/30 hover:border-accent-500/60 px-3 py-1.5 rounded-lg transition-colors"
                            >
                              {isEditing ? 'Cancel' : 'Edit'}
                            </button>
                          </>
                        )}
                        {confirmDeleteId === job.id ? (
                          <div className="flex items-center gap-2">
                            <Form method="post">
                              <input type="hidden" name="intent" value="delete" />
                              <input type="hidden" name="id" value={job.id} />
                              <button
                                type="submit"
                                className="text-xs text-red-400 hover:text-red-300 border border-red-500/30 px-3 py-1.5 rounded-lg transition-colors"
                              >
                                Confirm delete
                              </button>
                            </Form>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(job.id)}
                            className="text-xs text-red-400/60 hover:text-red-400 transition-colors"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Edit form */}
                    {isEditing && (
                      <div className="border-t border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 px-5 py-5">
                        <JobForm
                          job={job}
                          intent="update"
                          onCancel={() => setEditingId(null)}
                        />
                      </div>
                    )}

                    {/* Description preview */}
                    {!isEditing && job.description && (
                      <div className="border-t border-novaArc-elements-borderColor px-5 py-3">
                        <p className="text-xs text-novaArc-elements-textSecondary line-clamp-2">
                          {job.description}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
