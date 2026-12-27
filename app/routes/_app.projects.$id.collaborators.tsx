/**
 * _app.projects.$id.collaborators.tsx — Collaborators tab (route: /projects/:id/collaborators)
 *
 * - Members list with role selector and remove button (canManage)
 * - Pending invite list with cancel button (canManage)
 * - Invite form: email + role (canManage)
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne, queryMany, execute } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';

// ── Helpers ───────────────────────────────────────────────────────────────────

function initials(name: string | null | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  return parts.length >= 2
    ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
    : name.slice(0, 2).toUpperCase();
}

function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '';
  const n = iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z';
  const diff = Date.now() - new Date(n).getTime();
  if (isNaN(diff) || diff < 0) return '';
  const days = Math.floor(diff / 86_400_000);
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  return `${days}d ago`;
}

function expiresIn(iso: string | null | undefined): string {
  if (!iso) return '';
  const n = iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z';
  const diff = new Date(n).getTime() - Date.now();
  if (diff <= 0) return 'expired';
  const days = Math.ceil(diff / 86_400_000);
  return `${days}d`;
}

const ROLE_LABELS: Record<string, string> = {
  viewer: 'Viewer',
  editor: 'Editor',
  co_owner: 'Co-owner',
  owner: 'Owner',
};

const AVATAR_COLORS = [
  'bg-purple-500/20 text-purple-400',
  'bg-fuchsia-500/20 text-fuchsia-400',
  'bg-green-500/20 text-green-400',
  'bg-orange-500/20 text-orange-400',
  'bg-pink-500/20 text-pink-400',
  'bg-teal-500/20 text-teal-400',
];

function avatarColor(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const projectId = params.id;
  if (!projectId) throw redirect('/projects');

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const [project, membership] = await Promise.all([
    queryOne<{ owner_id: string }>(env.DB,
      `SELECT owner_user_id as owner_id FROM projects WHERE id = ?`, projectId),
    queryOne<{ role: string }>(env.DB,
      `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ?`, projectId, user.id),
  ]);

  if (!project) throw new Response('Project not found', { status: 404 });

  const isOwner = project.owner_id === user.id;
  const role = membership?.role ?? (isOwner ? 'owner' : null);
  if (!role) throw new Response('Forbidden', { status: 403 });

  const canManage = ['owner', 'co_owner'].includes(role);

  const [members, invites] = await Promise.all([
    queryMany<{ user_id: string; email: string; display_name: string | null; avatar_url: string | null; role: string; joined_at: string }>(
      env.DB,
      `SELECT pm.user_id, u.email, u.display_name, u.avatar_url, pm.role, pm.created_at as joined_at
       FROM project_memberships pm JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = ? ORDER BY pm.created_at ASC`,
      projectId,
    ),
    queryMany<{ id: string; invited_email: string; role: string; expires_at: string; created_at: string }>(
      env.DB,
      `SELECT id, invited_email, role, expires_at, created_at
       FROM project_invites
       WHERE project_id = ? AND status = 'pending' AND expires_at > datetime('now')
       ORDER BY created_at DESC`,
      projectId,
    ),
  ]);

  return json({
    projectId,
    userId: user.id,
    ownerId: project.owner_id,
    role,
    canManage,
    isOwner,
    members: members.map((m) => ({
      userId: m.user_id,
      email: m.email,
      name: m.display_name,
      avatarUrl: m.avatar_url,
      role: m.role,
      joinedAt: m.joined_at,
    })),
    invites: invites.map((i) => ({
      id: i.id,
      email: i.invited_email,
      role: i.role,
      expiresAt: i.expires_at,
      createdAt: i.created_at,
    })),
  });
}

// ── Action ────────────────────────────────────────────────────────────────────

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const projectId = params.id;
  if (!projectId) return json({ ok: false, intent: '', error: 'Missing project id' }, { status: 400 });

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const fd = await request.formData();
  const intent = (fd.get('intent') as string) ?? '';

  const [project, membership] = await Promise.all([
    queryOne<{ owner_id: string }>(env.DB,
      `SELECT owner_user_id as owner_id FROM projects WHERE id = ?`, projectId),
    queryOne<{ role: string }>(env.DB,
      `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ?`, projectId, user.id),
  ]);

  if (!project) return json({ ok: false, intent, error: 'Not found' }, { status: 404 });

  const isOwner = project.owner_id === user.id;
  const role = membership?.role ?? (isOwner ? 'owner' : null);
  if (!role) return json({ ok: false, intent, error: 'Forbidden' }, { status: 403 });
  const canManage = ['owner', 'co_owner'].includes(role);

  // ── Invite ─────────────────────────────────────────────────────────────────
  if (intent === 'invite' && canManage) {
    const email = (fd.get('email') as string | null)?.trim().toLowerCase();
    const inviteRole = fd.get('role') as string;
    if (!email) return json({ ok: false, intent, error: 'Email is required' }, { status: 400 });
    if (!['viewer', 'editor', 'co_owner'].includes(inviteRole))
      return json({ ok: false, intent, error: 'Invalid role' }, { status: 400 });

    // Prevent inviting owners/existing members
    const existing = await queryOne<{ user_id: string }>(env.DB,
      `SELECT pm.user_id FROM project_memberships pm JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = ? AND lower(u.email) = ?`, projectId, email);
    if (existing) return json({ ok: false, intent, error: 'This user is already a member.' }, { status: 409 });

    // Upsert invite (cancel any existing pending invite for same email)
    await execute(env.DB,
      `UPDATE project_invites SET status = 'cancelled'
       WHERE project_id = ? AND lower(invited_email) = ? AND status = 'pending'`,
      projectId, email).catch(() => undefined);

    await execute(env.DB,
      `INSERT INTO project_invites (id, project_id, created_by, invited_email, role, status, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', datetime('now', '+7 days'), datetime('now'), datetime('now'))`,
      nanoid(), projectId, user.id, email, inviteRole);

    return json({ ok: true, intent, message: `Invite sent to ${email}.` });
  }

  // ── Change role ────────────────────────────────────────────────────────────
  if (intent === 'changeRole' && canManage) {
    const targetId = fd.get('userId') as string;
    const newRole = fd.get('role') as string;
    if (!targetId) return json({ ok: false, intent, error: 'Missing userId' }, { status: 400 });
    if (!['viewer', 'editor', 'co_owner'].includes(newRole))
      return json({ ok: false, intent, error: 'Invalid role' }, { status: 400 });
    // Cannot change the project owner's role via this route
    if (targetId === project.owner_id)
      return json({ ok: false, intent, error: 'Cannot change the owner\'s role.' }, { status: 400 });
    await execute(env.DB,
      `UPDATE project_memberships SET role = ? WHERE project_id = ? AND user_id = ?`,
      newRole, projectId, targetId);
    return json({ ok: true, intent });
  }

  // ── Remove member ──────────────────────────────────────────────────────────
  if (intent === 'removeMember' && canManage) {
    const targetId = fd.get('userId') as string;
    if (!targetId) return json({ ok: false, intent, error: 'Missing userId' }, { status: 400 });
    if (targetId === project.owner_id)
      return json({ ok: false, intent, error: 'Cannot remove the project owner.' }, { status: 400 });
    if (targetId === user.id)
      return json({ ok: false, intent, error: 'Use "Leave project" to remove yourself.' }, { status: 400 });
    await execute(env.DB,
      `DELETE FROM project_memberships WHERE project_id = ? AND user_id = ?`, projectId, targetId);
    return json({ ok: true, intent });
  }

  // ── Cancel invite ──────────────────────────────────────────────────────────
  if (intent === 'cancelInvite' && canManage) {
    const inviteId = fd.get('inviteId') as string;
    if (!inviteId) return json({ ok: false, intent, error: 'Missing inviteId' }, { status: 400 });
    await execute(env.DB,
      `UPDATE project_invites SET status = 'cancelled' WHERE id = ? AND project_id = ?`,
      inviteId, projectId);
    return json({ ok: true, intent });
  }

  return json({ ok: false, intent, error: 'Unknown intent or insufficient permissions' }, { status: 400 });
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function CollaboratorsPage() {
  const { projectId, userId, ownerId, canManage, members, invites } = useLoaderData<typeof loader>();
  const actionData = useActionData<{ ok: boolean; intent: string; error?: string; message?: string }>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === 'submitting';
  const submittingIntent = navigation.formData?.get('intent') as string | undefined;

  return (
    <div className="flex flex-col gap-6">
      {/* Feedback */}
      {actionData?.ok === false && actionData.error && (
        <div className="px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
          {actionData.error}
        </div>
      )}
      {actionData?.ok && actionData.message && (
        <div className="px-4 py-3 rounded-lg bg-green-500/10 border border-green-500/30 text-green-400 text-sm">
          {actionData.message}
        </div>
      )}

      {/* ── Invite form ────────────────────────────────────────── */}
      {canManage && (
        <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5">
          <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary mb-4">Invite collaborator</h2>
          <Form method="post" className="flex flex-col sm:flex-row gap-2">
            <input type="hidden" name="intent" value="invite" />
            <input
              name="email"
              type="email"
              required
              placeholder="colleague@example.com"
              className="flex-1 px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 transition-colors"
            />
            <select
              name="role"
              defaultValue="editor"
              className="px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 transition-colors"
            >
              <option value="viewer">Viewer — read only</option>
              <option value="editor">Editor — can edit</option>
              <option value="co_owner">Co-owner — full access</option>
            </select>
            <button
              type="submit"
              disabled={isSubmitting && submittingIntent === 'invite'}
              className="px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {isSubmitting && submittingIntent === 'invite' ? 'Sending…' : 'Send invite'}
            </button>
          </Form>
        </div>
      )}

      {/* ── Members list ───────────────────────────────────────── */}
      <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-hidden">
        <div className="px-5 py-4 border-b border-novaArc-elements-borderColor">
          <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary">
            Members <span className="text-novaArc-elements-textSecondary font-normal">({members.length})</span>
          </h2>
        </div>
        {members.length === 0 ? (
          <div className="px-5 py-8 text-center text-xs text-novaArc-elements-textSecondary">No members yet.</div>
        ) : (
          <ul className="divide-y divide-novaArc-elements-borderColor">
            {members.map((member) => {
              const isMe = member.userId === userId;
              const isThisOwner = member.userId === ownerId;
              const canRemove = canManage && !isMe && !isThisOwner;
              const canChangeRole = canManage && !isThisOwner;

              return (
                <li key={member.userId} className="flex items-center gap-3 px-5 py-3">
                  {/* Avatar */}
                  <div
                    className={classNames(
                      'w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold flex-shrink-0',
                      avatarColor(member.userId),
                    )}
                  >
                    {initials(member.name)}
                  </div>

                  {/* Name + email */}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-novaArc-elements-textPrimary truncate">
                      {member.name ?? member.email}
                      {isMe && <span className="ml-1.5 text-xs text-novaArc-elements-textSecondary font-normal">(you)</span>}
                    </p>
                    <p className="text-xs text-novaArc-elements-textSecondary truncate">{member.email}</p>
                  </div>

                  {/* Role — selector (canManage) or badge */}
                  {canChangeRole ? (
                    <Form method="post" className="flex-shrink-0">
                      <input type="hidden" name="intent" value="changeRole" />
                      <input type="hidden" name="userId" value={member.userId} />
                      <select
                        name="role"
                        defaultValue={member.role}
                        onChange={(e) => e.currentTarget.form?.requestSubmit()}
                        className="px-2 py-1 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-xs text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 transition-colors"
                      >
                        <option value="viewer">Viewer</option>
                        <option value="editor">Editor</option>
                        <option value="co_owner">Co-owner</option>
                      </select>
                    </Form>
                  ) : (
                    <span className="flex-shrink-0 text-xs px-2 py-1 rounded-full bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary capitalize">
                      {ROLE_LABELS[member.role] ?? member.role}
                    </span>
                  )}

                  {/* Joined date */}
                  <span className="hidden sm:block flex-shrink-0 text-xs text-novaArc-elements-textSecondary w-16 text-right" suppressHydrationWarning>
                    {timeAgo(member.joinedAt)}
                  </span>

                  {/* Remove */}
                  {canRemove ? (
                    <Form method="post" className="flex-shrink-0">
                      <input type="hidden" name="intent" value="removeMember" />
                      <input type="hidden" name="userId" value={member.userId} />
                      <button
                        type="submit"
                        disabled={isSubmitting}
                        title="Remove member"
                        className="p-1.5 rounded text-novaArc-elements-textSecondary hover:text-red-400 hover:bg-red-500/10 transition-colors disabled:opacity-50"
                      >
                        <div className="i-ph:x-bold w-3.5 h-3.5" />
                      </button>
                    </Form>
                  ) : (
                    <div className="w-7 flex-shrink-0" />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* ── Pending invites ────────────────────────────────────── */}
      {invites.length > 0 && (
        <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-hidden">
          <div className="px-5 py-4 border-b border-novaArc-elements-borderColor">
            <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary">
              Pending invites <span className="text-novaArc-elements-textSecondary font-normal">({invites.length})</span>
            </h2>
          </div>
          <ul className="divide-y divide-novaArc-elements-borderColor">
            {invites.map((invite) => (
              <li key={invite.id} className="flex items-center gap-3 px-5 py-3">
                {/* Placeholder avatar */}
                <div className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor">
                  <div className="i-ph:envelope-bold w-3.5 h-3.5 text-novaArc-elements-textSecondary" />
                </div>

                {/* Email */}
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-novaArc-elements-textPrimary truncate">{invite.email}</p>
                  <p className="text-xs text-novaArc-elements-textSecondary">
                    Expires in {expiresIn(invite.expiresAt)}
                  </p>
                </div>

                {/* Role badge */}
                <span className="flex-shrink-0 text-xs px-2 py-1 rounded-full bg-yellow-500/10 border border-yellow-500/30 text-yellow-400 capitalize">
                  {ROLE_LABELS[invite.role] ?? invite.role}
                </span>

                {/* Pending badge */}
                <span className="hidden sm:block flex-shrink-0 text-xs text-novaArc-elements-textSecondary">pending</span>

                {/* Cancel */}
                {canManage && (
                  <Form method="post" className="flex-shrink-0">
                    <input type="hidden" name="intent" value="cancelInvite" />
                    <input type="hidden" name="inviteId" value={invite.id} />
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      title="Cancel invite"
                      className="p-1.5 rounded text-novaArc-elements-textSecondary hover:text-red-400 hover:bg-red-500/10 transition-colors disabled:opacity-50"
                    >
                      <div className="i-ph:x-bold w-3.5 h-3.5" />
                    </button>
                  </Form>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
