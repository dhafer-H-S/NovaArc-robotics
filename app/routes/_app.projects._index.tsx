/**
 * _app.projects._index.tsx — All Projects page (route: /projects)
 *
 * Spec: 02-projects-all.md
 * - Search, sort, grid of project cards
 * - Context menu: open, star, rename, duplicate, delete
 * - Empty & error states
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, Link, useLoaderData, useNavigation, useSearchParams } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryMany, execute } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';
import { useT } from '~/lib/i18n';

// ── Types ─────────────────────────────────────────────────────────────────────

interface Project {
  id: string;
  name: string;
  description: string | null;
  ownerName: string;
  role: string;
  isStarred: boolean;
  visibility: string;
  lastEditedAt: string;
  previewImageUrl: string | null;
  kind: string;
  href: string;
}

/** Small coloured badge + preview icon per project kind. */
const KIND_META: Record<string, { label: string; color: string; icon: string }> = {
  app: { label: 'App', color: '#0ea5e9', icon: 'i-ph:app-window-bold' },
  robotics: { label: 'Robotics', color: '#f59e0b', icon: 'i-ph:robot-bold' },
  marketing: { label: 'Marketing', color: '#d946ef', icon: 'i-ph:megaphone-bold' },
};

function kindMeta(kind: string) {
  return KIND_META[kind] ?? KIND_META.app;
}

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const url = new URL(request.url);
  const query = url.searchParams.get('q') ?? '';
  const sort  = url.searchParams.get('sort') ?? 'lastEdited';

  const orderClause =
    sort === 'name' ? 'p.title ASC'
    : sort === 'created' ? 'p.created_at DESC'
    :                      'p.updated_at DESC';

  const rows = await queryMany<{
    id: string; name: string; description: string | null; owner_name: string;
    role: string; is_starred: number; visibility: string;
    updated_at: string; preview_image_url: string | null;
    kind: string; robotics_id: string | null;
  }>(
    env.DB,
    `SELECT p.id, p.title as name, p.description,
            u.display_name as owner_name,
            pm.role,
            COALESCE(pi2.is_starred, 0) as is_starred,
            p.visibility, p.updated_at, p.preview_image_url,
            p.kind, rp.id as robotics_id
     FROM project_memberships pm
     JOIN projects p ON p.id = pm.project_id
     JOIN users u ON u.id = p.owner_user_id
     LEFT JOIN project_interactions pi2 ON pi2.project_id = p.id AND pi2.user_id = ?
     LEFT JOIN robotics_projects rp ON rp.project_id = p.id
     WHERE pm.user_id = ? AND p.status = 'active' AND p.kind IN ('app', 'robotics', 'marketing')
       AND (? = '' OR p.title LIKE '%' || ? || '%')
     ORDER BY ${orderClause}
     LIMIT 60`,
    user.id, user.id, query, query,
  );

  // Route each project to the right workspace based on its kind.
  const linkFor = (r: { id: string; kind: string; robotics_id: string | null }): string => {
    if (r.kind === 'robotics') return r.robotics_id ? `/robotics/${r.robotics_id}` : '/robotics';
    if (r.kind === 'marketing') return `/marketing/${r.id}`;
    return `/projects/${r.id}`;
  };

  return json({
    projects: rows.map((r) => ({
      id: r.id, name: r.name, description: r.description,
      ownerName: r.owner_name, role: r.role,
      isStarred: Boolean(r.is_starred),
      visibility: r.visibility, lastEditedAt: r.updated_at,
      previewImageUrl: r.preview_image_url,
      kind: r.kind, href: linkFor(r),
    })),
    query,
    sort,
  });
}

// ── Action ────────────────────────────────────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const fd = await request.formData();
  const intent    = fd.get('intent') as string;
  const projectId = fd.get('projectId') as string | null;

  if (!projectId) return json({ ok: false }, { status: 400 });

  if (intent === 'star') {
    await execute(env.DB,
      `INSERT INTO project_interactions (project_id, user_id, is_starred, starred_at) VALUES (?, ?, 1, datetime('now'))
       ON CONFLICT(project_id, user_id) DO UPDATE SET is_starred = 1, starred_at = datetime('now'), updated_at = datetime('now')`,
      projectId, user.id);
  } else if (intent === 'unstar') {
    await execute(env.DB,
      `UPDATE project_interactions SET is_starred = 0, starred_at = NULL, updated_at = datetime('now') WHERE project_id = ? AND user_id = ?`,
      projectId, user.id);
  } else if (intent === 'delete') {
    await execute(env.DB,
      `UPDATE projects SET status = 'deleted', updated_at = datetime('now') WHERE id = ? AND owner_user_id = ?`,
      projectId, user.id);
  }

  return json({ ok: true });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

// ── Card ──────────────────────────────────────────────────────────────────────

function ProjectCard({ project }: { project: Project }) {
  const meta = kindMeta(project.kind);
  return (
    <div className="group relative flex flex-col rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-hidden hover:border-accent/40 transition-colors">
      {/* Preview */}
      <Link to={project.href} className="block h-36 bg-novaArc-elements-background-depth-3 overflow-hidden relative">
        {project.previewImageUrl
          ? <img src={project.previewImageUrl} alt={project.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
          : <div className="w-full h-full flex items-center justify-center"><div className={classNames(meta.icon, 'w-10 h-10')} style={{ color: meta.color, opacity: 0.4 }} /></div>
        }
        {/* Kind badge */}
        <span
          className="absolute top-2 left-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wide"
          style={{ background: `${meta.color}22`, color: meta.color, border: `1px solid ${meta.color}55` }}
        >
          <div className={classNames(meta.icon, 'w-3 h-3')} />
          {meta.label}
        </span>
      </Link>

      {/* Meta */}
      <div className="flex items-start gap-2 px-3 py-2.5">
        <div className="flex-1 min-w-0">
          <Link to={project.href} className="text-sm font-medium text-novaArc-elements-textPrimary truncate block hover:text-accent">
            {project.name}
          </Link>
          <p className="text-xs text-novaArc-elements-textSecondary mt-0.5" suppressHydrationWarning>
            {project.ownerName} · {timeAgo(project.lastEditedAt)}
          </p>
        </div>

        {/* Star toggle */}
        <Form method="post">
          <input type="hidden" name="projectId" value={project.id} />
          <input type="hidden" name="intent" value={project.isStarred ? 'unstar' : 'star'} />
          <button type="submit" aria-label={project.isStarred ? 'Unstar' : 'Star'}
            className={classNames('w-7 h-7 flex items-center justify-center rounded-md hover:bg-novaArc-elements-item-backgroundActive transition-colors',
              project.isStarred ? 'text-yellow-400' : 'text-novaArc-elements-textSecondary opacity-0 group-hover:opacity-100'
            )}>
            <div className={classNames('w-4 h-4', project.isStarred ? 'i-ph:star-fill' : 'i-ph:star-bold')} />
          </button>
        </Form>
      </div>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function AllProjectsPage() {
  const { projects, query, sort } = useLoaderData<typeof loader>();
  const [, setSearchParams] = useSearchParams();
  const navigation = useNavigation();
  const isLoading = navigation.state === 'loading';

  return (
    <div className="px-6 py-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-5">
        <h1 className="text-lg font-semibold text-novaArc-elements-textPrimary">
          All projects
          <span className="ml-2 text-sm font-normal text-novaArc-elements-textSecondary">({projects.length})</span>
        </h1>
        <Link to="/projects/new"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors">
          <div className="i-ph:plus-bold w-4 h-4" />
          New project
        </Link>
      </div>

      {/* Utility row */}
      <div className="flex items-center gap-3 mb-6">
        <Form method="get" className="flex-1 max-w-xs relative">
          <div className="i-ph:magnifying-glass-bold absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-novaArc-elements-textSecondary" />
          <input name="q" defaultValue={query} type="search" placeholder="Search projects…"
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60 transition-colors" />
        </Form>

        <select
          value={sort}
          onChange={(e) => setSearchParams((p) => { p.set('sort', e.target.value); return p; })}
          className="px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary focus:outline-none">
          <option value="lastEdited">Last edited</option>
          <option value="created">Date created</option>
          <option value="name">Name</option>
        </select>
      </div>

      {/* Grid */}
      {isLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-52 rounded-xl bg-novaArc-elements-background-depth-2 animate-pulse" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <div className="text-center py-20">
          <div className="i-ph:folder-open-bold w-12 h-12 mx-auto mb-3 text-novaArc-elements-textSecondary opacity-30" />
          <p className="text-sm text-novaArc-elements-textSecondary">
            {query ? `No projects matching "${query}"` : 'No projects yet. Create your first one!'}
          </p>
          {!query && (
            <Link to="/projects/new" className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors">
              <div className="i-ph:plus-bold w-4 h-4" /> New project
            </Link>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {projects.map((p) => <ProjectCard key={p.id} project={p} />)}
        </div>
      )}
    </div>
  );
}
