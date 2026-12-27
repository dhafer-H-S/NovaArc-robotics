/**
 * _app.projects.shared.tsx — Shared with you page (route: /projects/shared)
 *
 * Spec: 06-projects-shared-with-you.md
 * - Two tabs: Shared projects | Shared sites
 * - Accept/reject pending invites
 * - Leave access action
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, Link, useLoaderData, useSearchParams } from '@remix-run/react';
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

  const [sharedProjects, pendingInvites] = await Promise.all([
    queryMany<{
      id: string; name: string; owner_name: string;
      role: string; updated_at: string; invite_status: string;
    }>(
      env.DB,
      `SELECT p.id, p.title as name, u.display_name as owner_name,
              pm.role, p.updated_at,
              COALESCE(pi_inv.status, 'accepted') as invite_status
       FROM project_memberships pm
       JOIN projects p ON p.id = pm.project_id
       JOIN users u ON u.id = p.owner_user_id
       LEFT JOIN project_invites pi_inv ON pi_inv.project_id = p.id AND pi_inv.invited_user_id = pm.user_id
       WHERE pm.user_id = ? AND p.owner_user_id != ? AND p.status = 'active' AND p.kind = 'app'
         AND COALESCE(pi_inv.status, 'accepted') = 'accepted'
       ORDER BY p.updated_at DESC LIMIT 40`,
      user.id, user.id,
    ),
    queryMany<{
      id: string; project_id: string; project_name: string;
      owner_name: string; role: string; created_at: string;
    }>(
      env.DB,
      `SELECT pi.id, pi.project_id, p.title as project_name,
              u.display_name as owner_name, pi.role, pi.created_at
       FROM project_invites pi
       JOIN projects p ON p.id = pi.project_id
       JOIN users u ON u.id = p.owner_user_id
       WHERE pi.status = 'pending'
         AND (pi.invited_user_id = ? OR pi.invited_email = (SELECT email FROM users WHERE id = ? LIMIT 1))
       ORDER BY pi.created_at DESC`,
      user.id, user.id,
    ),
  ]);

  // Mark all project_invite notifications as read now that the user is viewing this page
  await execute(
    env.DB,
    `UPDATE notifications SET read = 1 WHERE user_id = ? AND type = 'project_invite' AND read = 0`,
    user.id,
  ).catch(() => { /* non-critical */ });

  return json({
    sharedProjects: sharedProjects.map((r) => ({
      id: r.id, name: r.name, ownerName: r.owner_name,
      role: r.role, lastEditedAt: r.updated_at,
    })),
    pendingInvites: pendingInvites.map((r) => ({
      inviteId: r.id, projectId: r.project_id,
      projectName: r.project_name, ownerName: r.owner_name,
      role: r.role, createdAt: r.created_at,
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
  const inviteId  = fd.get('inviteId') as string | null;
  const projectId = fd.get('projectId') as string | null;

  if ((intent === 'accept' || intent === 'reject') && inviteId) {
    const status = intent === 'accept' ? 'accepted' : 'rejected';
    // Match by invited_user_id OR by email (for invites created before user lookup was added)
    await execute(env.DB,
      `UPDATE project_invites SET status = ?, invited_user_id = ?, updated_at = datetime('now')
       WHERE id = ?
         AND (invited_user_id = ? OR invited_email = (SELECT email FROM users WHERE id = ? LIMIT 1))`,
      status, user.id, inviteId, user.id, user.id);
    if (intent === 'accept' && projectId) {
      const role = fd.get('role') as string ?? 'viewer';
      await execute(env.DB,
        `INSERT OR IGNORE INTO project_memberships (project_id, user_id, role, invite_status, created_at)
         VALUES (?, ?, ?, 'accepted', datetime('now'))`,
        projectId, user.id, role);
    }
  } else if (intent === 'leave' && projectId) {
    await execute(env.DB,
      `DELETE FROM project_memberships WHERE project_id = ? AND user_id = ?`,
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

const ROLE_COLORS: Record<string, string> = {
  co_owner: 'bg-purple-500/10 text-purple-400',
  editor:   'bg-purple-500/10 text-purple-400',
  viewer:   'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary',
};

export default function SharedProjectsPage() {
  const { sharedProjects, pendingInvites } = useLoaderData<typeof loader>();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') ?? 'projects';

  return (
    <div className="px-6 py-6">
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-lg font-semibold text-novaArc-elements-textPrimary">
          Shared with you
          <span className="ml-2 text-sm font-normal text-novaArc-elements-textSecondary">({sharedProjects.length})</span>
        </h1>
      </div>

      {/* Inner tabs */}
      <div className="flex gap-1 mb-6 border-b border-novaArc-elements-borderColor">
        {(['projects', 'sites'] as const).map((t) => (
          <button key={t} onClick={() => setSearchParams({ tab: t })}
            className={classNames(
              'px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors capitalize',
              tab === t
                ? 'border-accent text-novaArc-elements-textPrimary'
                : 'border-transparent text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary',
            )}>
            Shared {t}
          </button>
        ))}
      </div>

      {/* Pending invites banner */}
      {tab === 'projects' && pendingInvites.length > 0 && (
        <div className="mb-6 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-4">
          <p className="text-sm font-medium text-novaArc-elements-textPrimary mb-3">
            Pending invites ({pendingInvites.length})
          </p>
          <div className="flex flex-col gap-2">
            {pendingInvites.map((inv) => (
              <div key={inv.inviteId} className="flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-novaArc-elements-textPrimary truncate">{inv.projectName}</p>
                  <p className="text-xs text-novaArc-elements-textSecondary">
                    from {inv.ownerName} · as {inv.role}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Form method="post">
                    <input type="hidden" name="intent" value="accept" />
                    <input type="hidden" name="inviteId" value={inv.inviteId} />
                    <input type="hidden" name="projectId" value={inv.projectId} />
                    <input type="hidden" name="role" value={inv.role} />
                    <button type="submit"
                      className="px-3 py-1.5 rounded-lg bg-accent text-white text-xs font-medium hover:bg-accent/90 transition-colors">
                      Accept
                    </button>
                  </Form>
                  <Form method="post">
                    <input type="hidden" name="intent" value="reject" />
                    <input type="hidden" name="inviteId" value={inv.inviteId} />
                    <button type="submit"
                      className="px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-xs text-novaArc-elements-textSecondary hover:text-red-400 hover:border-red-400/40 transition-colors">
                      Decline
                    </button>
                  </Form>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Shared projects tab */}
      {tab === 'projects' && (
        sharedProjects.length === 0 ? (
          <div className="text-center py-20">
            <div className="i-ph:users-bold w-12 h-12 mx-auto mb-3 text-novaArc-elements-textSecondary opacity-30" />
            <p className="text-sm text-novaArc-elements-textSecondary mb-4">No shared projects yet.</p>
            <a href="https://novaarc.app/help" target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-sm text-accent hover:underline">
              Read more <div className="i-ph:arrow-square-out-bold w-3.5 h-3.5" />
            </a>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {sharedProjects.map((p) => (
              <div key={p.id}
                className="group flex items-center gap-4 px-3 py-3 rounded-lg hover:bg-novaArc-elements-item-backgroundActive transition-colors">
                <div className="flex-1 min-w-0">
                  <Link to={`/projects/${p.id}`}
                    className="text-sm font-medium text-novaArc-elements-textPrimary truncate block hover:text-accent">
                    {p.name}
                  </Link>
                  <p className="text-xs text-novaArc-elements-textSecondary mt-0.5" suppressHydrationWarning>
                    {p.ownerName} · edited {timeAgo(p.lastEditedAt)}
                  </p>
                </div>
                <span className={classNames(
                  'text-[11px] font-medium px-2 py-0.5 rounded-full capitalize flex-shrink-0',
                  ROLE_COLORS[p.role] ?? ROLE_COLORS.viewer,
                )}>
                  {p.role.replace('_', ' ')}
                </span>
                <Form method="post" className="opacity-0 group-hover:opacity-100 transition-opacity">
                  <input type="hidden" name="intent" value="leave" />
                  <input type="hidden" name="projectId" value={p.id} />
                  <button type="submit" aria-label="Leave project"
                    className="text-xs text-novaArc-elements-textSecondary hover:text-red-400 px-2 py-1 rounded transition-colors">
                    Leave
                  </button>
                </Form>
              </div>
            ))}
          </div>
        )
      )}

      {/* Shared sites tab — placeholder (sites API is separate) */}
      {tab === 'sites' && (
        <div className="text-center py-20">
          <div className="i-ph:globe-bold w-12 h-12 mx-auto mb-3 text-novaArc-elements-textSecondary opacity-30" />
          <p className="text-sm text-novaArc-elements-textSecondary mb-4">No shared sites yet.</p>
          <a href="https://novaarc.app/help" target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sm text-accent hover:underline">
            Read more <div className="i-ph:arrow-square-out-bold w-3.5 h-3.5" />
          </a>
        </div>
      )}
    </div>
  );
}
