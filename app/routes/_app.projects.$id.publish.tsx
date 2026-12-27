/**
 * _app.projects.$id.publish.tsx — Publish to Marketplace page (route: /projects/:id/publish)
 *
 * Lets the project owner fill in a marketplace listing form and submit for review.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, Link, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne, execute, newId } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';

const CATEGORIES = ['app', 'tool', 'template', 'plugin', 'other'] as const;

// ── Loader ─────────────────────────────────────────────────────────────────────

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const projectId = params.id;
  if (!projectId) throw redirect('/projects');

  let user: { id: string };
  try { user = await requireAuth(request, env, requestId); }
  catch { throw redirect('/login'); }

  const project = await queryOne<{ id: string; owner_user_id: string; title: string; description: string | null }>(
    env.DB,
    `SELECT id, owner_user_id, title, description FROM projects WHERE id = ? AND status != 'deleted'`,
    projectId,
  );
  if (!project) throw new Response('Not found', { status: 404 });
  if (project.owner_user_id !== user.id) throw new Response('Forbidden', { status: 403 });

  // Redirect if already listed
  const existing = await queryOne<{ id: string; status: string }>(
    env.DB,
    `SELECT id, status FROM marketplace_listings WHERE project_id = ? AND status NOT IN ('rejected','withdrawn') ORDER BY created_at DESC LIMIT 1`,
    projectId,
  );
  if (existing) throw redirect(`/projects/${projectId}`);

  return json({ project: { id: project.id, title: project.title, description: project.description } });
}

// ── Action ─────────────────────────────────────────────────────────────────────

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const projectId = params.id;
  if (!projectId) return json({ error: 'Missing project id' }, { status: 400 });

  let user: { id: string };
  try { user = await requireAuth(request, env, requestId); }
  catch { return json({ error: 'Unauthorized' }, { status: 401 }); }

  const project = await queryOne<{ id: string; owner_user_id: string }>(
    env.DB,
    `SELECT id, owner_user_id FROM projects WHERE id = ? AND status != 'deleted'`,
    projectId,
  );
  if (!project || project.owner_user_id !== user.id) {
    return json({ error: 'Not found' }, { status: 404 });
  }

  const fd = await request.formData();
  const name = String(fd.get('name') ?? '').trim();
  const description = String(fd.get('description') ?? '').trim();
  const category = String(fd.get('category') ?? '').trim();
  const tags = String(fd.get('tags') ?? '').trim();
  const demoUrl = String(fd.get('demoUrl') ?? '').trim();

  if (!name) return json({ error: 'Name is required' }, { status: 400 });
  if (!description) return json({ error: 'Description is required' }, { status: 400 });
  if (!CATEGORIES.includes(category as typeof CATEGORIES[number])) {
    return json({ error: 'Invalid category' }, { status: 400 });
  }

  // Prevent duplicate
  const existing = await queryOne<{ id: string }>(
    env.DB,
    `SELECT id FROM marketplace_listings WHERE project_id = ? AND status NOT IN ('rejected','withdrawn')`,
    projectId,
  );
  if (existing) return json({ error: 'A listing for this project is already pending or approved.' }, { status: 409 });

  await execute(env.DB,
    `INSERT INTO marketplace_listings (id, project_id, user_id, name, description, category, tags, demo_url, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', datetime('now'), datetime('now'))`,
    newId('ml'), projectId, user.id, name, description, category,
    tags || '', demoUrl || null,
  );

  throw redirect(`/projects/${projectId}?published=1`);
}

// ── Component ──────────────────────────────────────────────────────────────────

export default function PublishPage() {
  const { project } = useLoaderData<typeof loader>();
  const actionData = useActionData<{ error?: string }>();
  const nav = useNavigation();
  const isSubmitting = nav.state === 'submitting';

  return (
    <div className="max-w-xl">
      <div className="mb-6">
        <Link to={`/projects/${project.id}`} className="text-sm text-novaArc-elements-textSecondary hover:text-accent flex items-center gap-1 mb-4">
          <div className="i-ph:arrow-left w-4 h-4" />
          Back to project
        </Link>
        <h2 className="text-xl font-bold text-novaArc-elements-textPrimary">Publish to Marketplace</h2>
        <p className="text-sm text-novaArc-elements-textSecondary mt-1">
          Submit your project for review. Once approved it will appear in the NovaArc Marketplace.
        </p>
      </div>

      {actionData?.error && (
        <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-sm text-red-400">
          {actionData.error}
        </div>
      )}

      <Form method="post" className="space-y-5">
        {/* Listing name */}
        <div>
          <label className="block text-sm font-medium text-novaArc-elements-textPrimary mb-1.5">
            Listing name <span className="text-red-400">*</span>
          </label>
          <input
            name="name"
            defaultValue={project.title}
            placeholder="My Awesome App"
            maxLength={80}
            required
            className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60"
          />
        </div>

        {/* Description */}
        <div>
          <label className="block text-sm font-medium text-novaArc-elements-textPrimary mb-1.5">
            Description <span className="text-red-400">*</span>
          </label>
          <textarea
            name="description"
            defaultValue={project.description ?? ''}
            placeholder="Describe what your project does and who it's for…"
            rows={4}
            maxLength={500}
            required
            className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60 resize-none"
          />
        </div>

        {/* Category */}
        <div>
          <label className="block text-sm font-medium text-novaArc-elements-textPrimary mb-1.5">
            Category <span className="text-red-400">*</span>
          </label>
          <select
            name="category"
            defaultValue="app"
            required
            className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c} className="capitalize">{c.charAt(0).toUpperCase() + c.slice(1)}</option>
            ))}
          </select>
        </div>

        {/* Tags */}
        <div>
          <label className="block text-sm font-medium text-novaArc-elements-textPrimary mb-1.5">
            Tags
            <span className="text-novaArc-elements-textSecondary font-normal ml-1">(comma-separated)</span>
          </label>
          <input
            name="tags"
            placeholder="react, dashboard, saas"
            maxLength={200}
            className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60"
          />
        </div>

        {/* Demo URL */}
        <div>
          <label className="block text-sm font-medium text-novaArc-elements-textPrimary mb-1.5">
            Demo URL
          </label>
          <input
            name="demoUrl"
            type="url"
            placeholder="https://my-app.novaarc.app"
            className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60"
          />
        </div>

        <div className="flex gap-3 pt-2">
          <button
            type="submit"
            disabled={isSubmitting}
            className={classNames(
              'flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors',
              isSubmitting ? 'opacity-50 cursor-not-allowed' : '',
            )}
          >
            <div className="i-ph:storefront-bold w-4 h-4" />
            {isSubmitting ? 'Submitting…' : 'Submit for review'}
          </button>
          <Link
            to={`/projects/${project.id}`}
            className="px-4 py-2.5 rounded-lg border border-novaArc-elements-borderColor text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors text-center"
          >
            Cancel
          </Link>
        </div>
      </Form>
    </div>
  );
}
