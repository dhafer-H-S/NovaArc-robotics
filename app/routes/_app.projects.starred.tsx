/**
 * _app.projects.starred.tsx — Starred projects page (route: /projects/starred)
 *
 * Spec: 04-projects-starred.md
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, Link, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryMany, execute } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const rows = await queryMany<{
    id: string; name: string; owner_name: string;
    role: string; updated_at: string; preview_image_url: string | null;
  }>(
    env.DB,
    `SELECT p.id, p.title as name, u.display_name as owner_name, pm.role,
            p.updated_at, p.preview_image_url
     FROM project_interactions pi2
     JOIN projects p ON p.id = pi2.project_id
     JOIN users u ON u.id = p.owner_user_id
     LEFT JOIN project_memberships pm ON pm.project_id = p.id AND pm.user_id = pi2.user_id
     WHERE pi2.user_id = ? AND pi2.is_starred = 1 AND p.status = 'active' AND p.kind = 'app'
     ORDER BY pi2.starred_at DESC LIMIT 40`,
    user.id,
  );

  return json({
    projects: rows.map((r) => ({
      id: r.id, name: r.name, ownerName: r.owner_name,
      role: r.role, lastEditedAt: r.updated_at, previewImageUrl: r.preview_image_url,
    })),
  });
}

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
  const projectId = fd.get('projectId') as string | null;
  if (!projectId) return json({ ok: false }, { status: 400 });

  await execute(env.DB,
    `UPDATE project_interactions SET is_starred = 0, starred_at = NULL, updated_at = datetime('now') WHERE project_id = ? AND user_id = ?`,
    projectId, user.id);

  return json({ ok: true });
}

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export default function StarredProjectsPage() {
  const { projects } = useLoaderData<typeof loader>();

  return (
    <div className="px-6 py-6">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-lg font-semibold text-novaArc-elements-textPrimary">
          Starred
          <span className="ml-2 text-sm font-normal text-novaArc-elements-textSecondary">({projects.length})</span>
        </h1>
      </div>

      {projects.length === 0 ? (
        <div className="text-center py-20">
          <div className="i-ph:star-bold w-12 h-12 mx-auto mb-3 text-novaArc-elements-textSecondary opacity-30" />
          <p className="text-sm text-novaArc-elements-textSecondary mb-4">No starred projects yet.</p>
          <Link to="/projects"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-novaArc-elements-borderColor text-sm text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors">
            Browse projects
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {projects.map((p) => (
            <div key={p.id} className="group flex flex-col rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-hidden hover:border-accent/40 transition-colors">
              <Link to={`/projects/${p.id}`} className="block h-36 bg-novaArc-elements-background-depth-3 overflow-hidden">
                {p.previewImageUrl
                  ? <img src={p.previewImageUrl} alt={p.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                  : <div className="w-full h-full flex items-center justify-center"><div className="i-ph:app-window-bold w-10 h-10 text-novaArc-elements-textSecondary opacity-30" /></div>
                }
              </Link>
              <div className="flex items-start gap-2 px-3 py-2.5">
                <div className="flex-1 min-w-0">
                  <Link to={`/projects/${p.id}`} className="text-sm font-medium text-novaArc-elements-textPrimary truncate block hover:text-accent">
                    {p.name}
                  </Link>
                  <p className="text-xs text-novaArc-elements-textSecondary mt-0.5" suppressHydrationWarning>
                    {p.ownerName} · {timeAgo(p.lastEditedAt)}
                  </p>
                </div>
                <Form method="post">
                  <input type="hidden" name="projectId" value={p.id} />
                  <button type="submit" aria-label="Unstar"
                    className="w-7 h-7 flex items-center justify-center rounded-md text-yellow-400 hover:bg-novaArc-elements-item-backgroundActive transition-colors">
                    <div className="i-ph:star-fill w-4 h-4" />
                  </button>
                </Form>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
