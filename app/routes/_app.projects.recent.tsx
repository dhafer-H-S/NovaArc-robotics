/**
 * _app.projects.recent.tsx — Recently viewed projects page (route: /projects/recent)
 *
 * Spec: 05-projects-recently-viewed.md
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, Link, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryMany, execute } from '~/lib/db/client';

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
    role: string; last_viewed_at: string; preview_image_url: string | null;
  }>(
    env.DB,
    `SELECT p.id, p.title as name, u.display_name as owner_name,
            pm.role, pi.last_viewed_at, p.preview_image_url
     FROM project_interactions pi
     JOIN projects p ON p.id = pi.project_id
     JOIN users u ON u.id = p.owner_user_id
     LEFT JOIN project_memberships pm ON pm.project_id = p.id AND pm.user_id = pi.user_id
     WHERE pi.user_id = ? AND pi.last_viewed_at IS NOT NULL AND p.status = 'active' AND p.kind = 'app'
     ORDER BY pi.last_viewed_at DESC LIMIT 40`,
    user.id,
  );

  return json({
    projects: rows.map((r) => ({
      id: r.id, name: r.name, ownerName: r.owner_name,
      role: r.role ?? 'viewer', lastViewedAt: r.last_viewed_at,
      previewImageUrl: r.preview_image_url,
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
  const intent    = fd.get('intent') as string;
  const projectId = fd.get('projectId') as string | null;

  if (intent === 'clear-all') {
    await execute(env.DB,
      `UPDATE project_interactions SET last_viewed_at = NULL WHERE user_id = ?`,
      user.id);
  } else if (intent === 'remove' && projectId) {
    await execute(env.DB,
      `UPDATE project_interactions SET last_viewed_at = NULL WHERE project_id = ? AND user_id = ?`,
      projectId, user.id);
  }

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

const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner', co_owner: 'Co-owner', editor: 'Editor', viewer: 'Viewer',
};

export default function RecentProjectsPage() {
  const { projects } = useLoaderData<typeof loader>();

  return (
    <div className="px-6 py-6">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-lg font-semibold text-novaArc-elements-textPrimary">Recently viewed</h1>
        {projects.length > 0 && (
          <Form method="post">
            <input type="hidden" name="intent" value="clear-all" />
            <button type="submit"
              className="text-xs text-novaArc-elements-textSecondary hover:text-red-400 transition-colors">
              Clear history
            </button>
          </Form>
        )}
      </div>

      {projects.length === 0 ? (
        <div className="text-center py-20">
          <div className="i-ph:clock-bold w-12 h-12 mx-auto mb-3 text-novaArc-elements-textSecondary opacity-30" />
          <p className="text-sm text-novaArc-elements-textSecondary">No recent projects yet.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          {projects.map((p) => (
            <div key={p.id}
              className="group flex items-center gap-4 px-3 py-3 rounded-lg hover:bg-novaArc-elements-item-backgroundActive transition-colors">
              {/* Thumbnail */}
              <div className="w-12 h-9 rounded-md overflow-hidden bg-novaArc-elements-background-depth-3 flex-shrink-0">
                {p.previewImageUrl
                  ? <img src={p.previewImageUrl} alt={p.name} className="w-full h-full object-cover" />
                  : <div className="w-full h-full flex items-center justify-center"><div className="i-ph:app-window-bold w-4 h-4 text-novaArc-elements-textSecondary opacity-40" /></div>
                }
              </div>

              <div className="flex-1 min-w-0">
                <Link to={`/projects/${p.id}`}
                  className="text-sm font-medium text-novaArc-elements-textPrimary truncate block hover:text-accent">
                  {p.name}
                </Link>
                <p className="text-xs text-novaArc-elements-textSecondary mt-0.5" suppressHydrationWarning>
                  {p.ownerName} · {ROLE_LABEL[p.role] ?? p.role} · viewed {timeAgo(p.lastViewedAt)}
                </p>
              </div>

              {/* Remove */}
              <Form method="post" className="opacity-0 group-hover:opacity-100 transition-opacity">
                <input type="hidden" name="intent" value="remove" />
                <input type="hidden" name="projectId" value={p.id} />
                <button type="submit" aria-label="Remove from recent"
                  className="w-7 h-7 flex items-center justify-center rounded-md text-novaArc-elements-textSecondary hover:text-red-400 hover:bg-novaArc-elements-background-depth-3 transition-colors">
                  <div className="i-ph:x-bold w-3.5 h-3.5" />
                </button>
              </Form>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
