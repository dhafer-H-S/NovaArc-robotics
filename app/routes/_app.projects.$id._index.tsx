/**
 * _app.projects.$id._index.tsx — Project overview tab (route: /projects/:id)
 *
 * - Metadata display with inline edit (name, description, visibility)
 * - Integrations status
 * - Danger zone: archive/restore, transfer, delete
 * - Leave project (non-owner members)
 * - Activity feed
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, Link, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { useState } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne, queryMany, execute } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';

// ── Helpers ───────────────────────────────────────────────────────────────────

function timeAgo(iso: string | null | undefined): string {
  if (!iso) return 'recently';
  const n = iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z';
  const diff = Date.now() - new Date(n).getTime();
  if (isNaN(diff) || diff < 0) return 'recently';
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function formatDate(iso: string) {
  const n = iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z';
  return new Date(n).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

const STATUS_STYLES: Record<string, string> = {
  active: 'bg-green-500/10 text-green-400',
  archived: 'bg-yellow-500/10 text-yellow-400',
  deleted: 'bg-red-500/10 text-red-400',
};

const ACTIVITY_ICONS: Record<string, string> = {
  project_renamed: 'i-ph:pencil-bold',
  project_archived: 'i-ph:archive-bold',
  project_restored: 'i-ph:arrow-counter-clockwise-bold',
  collaborator_added: 'i-ph:user-plus-bold',
  collaborator_removed: 'i-ph:user-minus-bold',
  default: 'i-ph:activity-bold',
};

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

  const [project, membership, collaboratorCount, activity, marketplaceListing] = await Promise.all([
    queryOne<{
      id: string; name: string; description: string | null;
      owner_id: string; owner_name: string; owner_email: string;
      status: string; visibility: string;
      github_connected: number; supabase_connected: number; netlify_connected: number;
      custom_domain: string | null; created_at: string; updated_at: string;
    }>(
      env.DB,
      `SELECT p.id, p.title as name, p.description,
              p.owner_user_id as owner_id, u.display_name as owner_name, u.email as owner_email,
              p.status, p.visibility,
              0 as github_connected, 0 as supabase_connected, 0 as netlify_connected,
              NULL as custom_domain, p.created_at, p.updated_at
       FROM projects p JOIN users u ON u.id = p.owner_user_id WHERE p.id = ?`,
      projectId,
    ),
    queryOne<{ role: string }>(env.DB,
      `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ?`, projectId, user.id),
    queryOne<{ cnt: number }>(env.DB,
      `SELECT COUNT(*) as cnt FROM project_memberships WHERE project_id = ?`, projectId),
    queryMany<{ id: string; event_type: string; actor_name: string; created_at: string }>(
      env.DB,
      `SELECT ae.id, ae.action as event_type, u.display_name as actor_name, ae.created_at
       FROM audit_events ae JOIN users u ON u.id = ae.actor_user_id
       WHERE ae.entity_id = ? AND ae.entity_type = 'project'
       ORDER BY ae.created_at DESC LIMIT 10`,
      projectId,
    ),
    queryOne<{ id: string; name: string; status: string; reject_reason: string | null }>(
      env.DB,
      `SELECT id, name, status, reject_reason FROM marketplace_listings WHERE project_id = ? ORDER BY created_at DESC LIMIT 1`,
      projectId,
    ),
  ]);

  if (!project) throw new Response('Project not found', { status: 404 });

  const isOwner = project.owner_id === user.id;
  const role = membership?.role ?? (isOwner ? 'owner' : null);
  if (!role) throw new Response('Forbidden', { status: 403 });

  return json({
    project: {
      id: project.id,
      name: project.name,
      description: project.description,
      owner: { id: project.owner_id, name: project.owner_name, email: project.owner_email },
      status: project.status,
      visibility: project.visibility,
      integrations: {
        github: Boolean(project.github_connected),
        supabase: Boolean(project.supabase_connected),
        netlify: Boolean(project.netlify_connected),
      },
      customDomain: project.custom_domain,
      createdAt: project.created_at,
      updatedAt: project.updated_at,
    },
    userId: user.id,
    role,
    canEdit: ['owner', 'co_owner', 'editor'].includes(role),
    canManage: ['owner', 'co_owner'].includes(role),
    isOwner,
    isMember: !!membership,
    collaboratorCount: collaboratorCount?.cnt ?? 0,
    activity: activity.map((a) => ({ id: a.id, type: a.event_type, actor: a.actor_name, createdAt: a.created_at })),
    marketplaceListing: marketplaceListing ?? null,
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
    queryOne<{ owner_id: string; status: string; title: string }>(env.DB,
      `SELECT owner_user_id as owner_id, status, title FROM projects WHERE id = ?`, projectId),
    queryOne<{ role: string }>(env.DB,
      `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ?`, projectId, user.id),
  ]);

  if (!project) return json({ ok: false, intent, error: 'Not found' }, { status: 404 });

  const isOwner = project.owner_id === user.id;
  const role = membership?.role ?? (isOwner ? 'owner' : null);
  const canManage = role ? ['owner', 'co_owner'].includes(role) : false;
  if (!role) return json({ ok: false, intent, error: 'Forbidden' }, { status: 403 });

  // ── Update name / description / visibility ─────────────────────────────────
  if (intent === 'update' && canManage) {
    const title = (fd.get('title') as string | null)?.trim()?.slice(0, 200);
    const description = (fd.get('description') as string | null)?.trim()?.slice(0, 1000) ?? null;
    const visibility = fd.get('visibility') as string;
    if (!title) return json({ ok: false, intent, error: 'Name is required' }, { status: 400 });
    if (!['private', 'team', 'link'].includes(visibility))
      return json({ ok: false, intent, error: 'Invalid visibility' }, { status: 400 });
    await execute(env.DB,
      `UPDATE projects SET title = ?, description = ?, visibility = ?, updated_at = datetime('now') WHERE id = ?`,
      title, description, visibility, projectId);
    if (title !== project.title) {
      await execute(env.DB,
        `UPDATE projects_fts SET title = ? WHERE rowid = (SELECT rowid FROM projects WHERE id = ?)`,
        title, projectId).catch(() => undefined);
    }
    return json({ ok: true, intent, updatedName: title });
  }

  // ── Archive ────────────────────────────────────────────────────────────────
  if (intent === 'archive' && canManage) {
    await execute(env.DB,
      `UPDATE projects SET status = 'archived', updated_at = datetime('now') WHERE id = ?`, projectId);
    return json({ ok: true, intent, newStatus: 'archived' });
  }

  // ── Restore ────────────────────────────────────────────────────────────────
  if (intent === 'restore' && canManage) {
    await execute(env.DB,
      `UPDATE projects SET status = 'active', updated_at = datetime('now') WHERE id = ?`, projectId);
    return json({ ok: true, intent, newStatus: 'active' });
  }

  // ── Delete ─────────────────────────────────────────────────────────────────
  if (intent === 'delete' && isOwner) {
    await execute(env.DB,
      `UPDATE projects SET status = 'deleted', updated_at = datetime('now') WHERE id = ?`, projectId);
    throw redirect('/projects');
  }

  // ── Transfer ownership ─────────────────────────────────────────────────────
  if (intent === 'transfer' && isOwner) {
    const targetEmail = (fd.get('targetEmail') as string | null)?.trim();
    if (!targetEmail) return json({ ok: false, intent, error: 'Target email is required' }, { status: 400 });
    const targetUser = await queryOne<{ id: string }>(env.DB, `SELECT id FROM users WHERE email = ?`, targetEmail);
    if (!targetUser) return json({ ok: false, intent, error: 'User not found' }, { status: 404 });
    await execute(env.DB,
      `INSERT OR IGNORE INTO project_transfers (id, project_id, from_user_id, to_user_id, status, created_at)
       VALUES (?, ?, ?, ?, 'pending', datetime('now'))`,
      nanoid(), projectId, user.id, targetUser.id).catch(() => undefined);
    return json({ ok: true, intent, message: 'Transfer invitation sent.' });
  }

  // ── Leave (non-owner members) ──────────────────────────────────────────────
  if (intent === 'leave') {
    if (isOwner)
      return json({ ok: false, intent, error: 'Owners cannot leave. Transfer ownership first.' }, { status: 400 });
    if (!membership)
      return json({ ok: false, intent, error: 'You are not a member.' }, { status: 400 });
    await execute(env.DB,
      `DELETE FROM project_memberships WHERE project_id = ? AND user_id = ?`, projectId, user.id);
    throw redirect('/projects');
  }

  return json({ ok: false, intent, error: 'Unknown intent' }, { status: 400 });
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function ProjectOverviewPage() {
  const { project, role, canEdit, canManage, isOwner, isMember, collaboratorCount, activity, marketplaceListing } =
    useLoaderData<typeof loader>();
  const actionData = useActionData<{
    ok: boolean; intent: string; error?: string; message?: string; newStatus?: string; updatedName?: string;
  }>();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === 'submitting';
  const submittingIntent = navigation.formData?.get('intent') as string | undefined;

  const [showEdit, setShowEdit] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [showTransferForm, setShowTransferForm] = useState(false);

  // Close edit form on successful update
  if (actionData?.intent === 'update' && actionData?.ok && showEdit) setShowEdit(false);

  const currentStatus = actionData?.newStatus ?? project.status;
  const displayName = actionData?.updatedName ?? project.name;

  return (
    <div>
      {/* Header */}
      <div className="flex items-start gap-4 mb-6">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-3 mb-1">
            <h1 className="text-xl font-bold text-novaArc-elements-textPrimary truncate">{displayName}</h1>
            <span
              className={classNames(
                'text-xs font-medium px-2 py-0.5 rounded-full capitalize',
                STATUS_STYLES[currentStatus] ?? STATUS_STYLES.active,
              )}
            >
              {currentStatus}
            </span>
          </div>
          {project.description && !showEdit && (
            <p className="text-sm text-novaArc-elements-textSecondary mt-0.5">{project.description}</p>
          )}
        </div>
        {canEdit && (
          <Link
            to={`/chat/${project.id}`}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors flex-shrink-0"
          >
            <div className="i-ph:lightning-bold w-4 h-4" />
            Open
          </Link>
        )}
      </div>

      {/* Feedback banners */}
      {actionData?.ok === false && actionData.error && (
        <div className="mb-6 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
          {actionData.error}
        </div>
      )}
      {actionData?.ok && actionData.message && (
        <div className="mb-6 px-4 py-3 rounded-lg bg-green-500/10 border border-green-500/30 text-green-400 text-sm">
          {actionData.message}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 flex flex-col gap-4">

          {/* Project details card */}
          <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary">Project details</h2>
              {canManage && !showEdit && (
                <button
                  type="button"
                  onClick={() => setShowEdit(true)}
                  className="flex items-center gap-1 px-2 py-1 rounded text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                >
                  <div className="i-ph:pencil-bold w-3.5 h-3.5" />
                  Edit
                </button>
              )}
            </div>

            {showEdit && canManage ? (
              <Form method="post" className="flex flex-col gap-3">
                <input type="hidden" name="intent" value="update" />
                <div>
                  <label className="block text-xs text-novaArc-elements-textSecondary mb-1">Project name</label>
                  <input
                    name="title"
                    defaultValue={displayName}
                    required
                    maxLength={200}
                    className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 transition-colors"
                  />
                </div>
                <div>
                  <label className="block text-xs text-novaArc-elements-textSecondary mb-1">
                    Description <span className="opacity-50">(optional)</span>
                  </label>
                  <textarea
                    name="description"
                    defaultValue={project.description ?? ''}
                    rows={3}
                    maxLength={1000}
                    className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 transition-colors resize-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-novaArc-elements-textSecondary mb-1">Visibility</label>
                  <select
                    name="visibility"
                    defaultValue={project.visibility}
                    className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 transition-colors"
                  >
                    <option value="private">Private — only you and collaborators</option>
                    <option value="team">Team — everyone in the workspace</option>
                    <option value="link">Link — anyone with the link</option>
                  </select>
                </div>
                <div className="flex gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={isSubmitting && submittingIntent === 'update'}
                    className="px-4 py-1.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 disabled:opacity-50 transition-colors"
                  >
                    {isSubmitting && submittingIntent === 'update' ? 'Saving…' : 'Save changes'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowEdit(false)}
                    className="px-4 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary text-sm hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              </Form>
            ) : (
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                <div>
                  <dt className="text-novaArc-elements-textSecondary text-xs mb-0.5">Owner</dt>
                  <dd className="text-novaArc-elements-textPrimary">{project.owner.name}</dd>
                </div>
                <div>
                  <dt className="text-novaArc-elements-textSecondary text-xs mb-0.5">Your role</dt>
                  <dd className="text-novaArc-elements-textPrimary capitalize">{role.replace('_', ' ')}</dd>
                </div>
                <div>
                  <dt className="text-novaArc-elements-textSecondary text-xs mb-0.5">Visibility</dt>
                  <dd className="text-novaArc-elements-textPrimary capitalize">{project.visibility}</dd>
                </div>
                <div>
                  <dt className="text-novaArc-elements-textSecondary text-xs mb-0.5">Collaborators</dt>
                  <dd className="text-novaArc-elements-textPrimary">{collaboratorCount}</dd>
                </div>
                <div>
                  <dt className="text-novaArc-elements-textSecondary text-xs mb-0.5">Created</dt>
                  <dd className="text-novaArc-elements-textPrimary">{formatDate(project.createdAt)}</dd>
                </div>
                <div>
                  <dt className="text-novaArc-elements-textSecondary text-xs mb-0.5">Last edited</dt>
                  <dd className="text-novaArc-elements-textPrimary" suppressHydrationWarning>{timeAgo(project.updatedAt)}</dd>
                </div>
                {project.customDomain && (
                  <div className="col-span-2">
                    <dt className="text-novaArc-elements-textSecondary text-xs mb-0.5">Custom domain</dt>
                    <dd className="text-novaArc-elements-textPrimary font-mono text-xs">{project.customDomain}</dd>
                  </div>
                )}
              </dl>
            )}
          </div>

          {/* Integrations */}
          <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5">
            <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary mb-4">Integrations</h2>
            <div className="flex flex-wrap gap-2">
              {(Object.entries(project.integrations) as [string, boolean][]).map(([key, connected]) => (
                <div
                  key={key}
                  className={classNames(
                    'flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium capitalize',
                    connected
                      ? 'border-green-500/30 bg-green-500/10 text-green-400'
                      : 'border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary',
                  )}
                >
                  <div className={classNames('w-3 h-3', connected ? 'i-ph:check-circle-bold' : 'i-ph:circle-bold')} />
                  {key}
                </div>
              ))}
            </div>
          </div>

          {/* Publish to Marketplace */}
          {isOwner && (
            <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5">
              <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary mb-3">Marketplace</h2>
              {marketplaceListing ? (
                <div className="flex items-center gap-3">
                  <div className={classNames(
                    'px-2.5 py-1 rounded-full text-xs font-medium capitalize',
                    marketplaceListing.status === 'approved' ? 'bg-green-500/10 text-green-400' :
                    marketplaceListing.status === 'pending' ? 'bg-yellow-500/10 text-yellow-400' :
                    'bg-red-500/10 text-red-400',
                  )}>
                    {marketplaceListing.status}
                  </div>
                  <p className="text-sm text-novaArc-elements-textSecondary">
                    {marketplaceListing.status === 'approved'
                      ? `Listed as "${marketplaceListing.name}"`
                      : marketplaceListing.status === 'pending'
                      ? 'Awaiting review'
                      : `Rejected${marketplaceListing.reject_reason ? `: ${marketplaceListing.reject_reason}` : ''}`}
                  </p>
                  <Link to="/marketplace" className="ml-auto text-xs text-accent hover:underline">View →</Link>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-4">
                  <p className="text-sm text-novaArc-elements-textSecondary">
                    Share your project with the NovaArc community.
                  </p>
                  <Link
                    to={`/projects/${project.id}/publish`}
                    className="flex-shrink-0 flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors"
                  >
                    <div className="i-ph:storefront-bold w-4 h-4" />
                    Publish
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* Danger zone — managers */}
          {canManage && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-5">
              <h2 className="text-sm font-semibold text-red-400 mb-4">Danger zone</h2>
              <div className="flex flex-col gap-3">
                {currentStatus === 'active' ? (
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-novaArc-elements-textPrimary">Archive project</p>
                      <p className="text-xs text-novaArc-elements-textSecondary">Hides the project without deleting it.</p>
                    </div>
                    <Form method="post">
                      <input type="hidden" name="intent" value="archive" />
                      <button
                        type="submit"
                        disabled={isSubmitting}
                        className="px-3 py-1.5 rounded-lg border border-yellow-500/40 text-yellow-400 text-xs hover:bg-yellow-500/10 transition-colors disabled:opacity-50"
                      >
                        Archive
                      </button>
                    </Form>
                  </div>
                ) : currentStatus === 'archived' ? (
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-novaArc-elements-textPrimary">Restore project</p>
                      <p className="text-xs text-novaArc-elements-textSecondary">Make the project active again.</p>
                    </div>
                    <Form method="post">
                      <input type="hidden" name="intent" value="restore" />
                      <button
                        type="submit"
                        disabled={isSubmitting}
                        className="px-3 py-1.5 rounded-lg border border-green-500/40 text-green-400 text-xs hover:bg-green-500/10 transition-colors disabled:opacity-50"
                      >
                        Restore
                      </button>
                    </Form>
                  </div>
                ) : null}

                {isOwner && (
                  <>
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-sm font-medium text-novaArc-elements-textPrimary">Transfer ownership</p>
                        <p className="text-xs text-novaArc-elements-textSecondary">
                          Send a transfer invitation to another user.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowTransferForm((v) => !v)}
                        className="px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary text-xs hover:bg-novaArc-elements-item-backgroundActive transition-colors flex-shrink-0"
                      >
                        Transfer
                      </button>
                    </div>
                    {showTransferForm && (
                      <Form method="post" className="flex gap-2">
                        <input type="hidden" name="intent" value="transfer" />
                        <input
                          name="targetEmail"
                          type="email"
                          required
                          placeholder="target@email.com"
                          className="flex-1 px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 transition-colors"
                        />
                        <button
                          type="submit"
                          disabled={isSubmitting}
                          className="px-3 py-1.5 rounded-lg bg-accent text-white text-xs font-medium disabled:opacity-50 hover:bg-accent/90 transition-colors"
                        >
                          Send
                        </button>
                      </Form>
                    )}

                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium text-novaArc-elements-textPrimary">Delete project</p>
                        <p className="text-xs text-novaArc-elements-textSecondary">
                          Permanently remove this project. Cannot be undone.
                        </p>
                      </div>
                      {!showDeleteConfirm ? (
                        <button
                          type="button"
                          onClick={() => setShowDeleteConfirm(true)}
                          className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-400 text-xs hover:bg-red-500/10 transition-colors"
                        >
                          Delete
                        </button>
                      ) : (
                        <div className="flex gap-2">
                          <Form method="post">
                            <input type="hidden" name="intent" value="delete" />
                            <button
                              type="submit"
                              disabled={isSubmitting}
                              className="px-3 py-1.5 rounded-lg bg-red-500 text-white text-xs font-medium disabled:opacity-50 hover:bg-red-600 transition-colors"
                            >
                              Confirm delete
                            </button>
                          </Form>
                          <button
                            type="button"
                            onClick={() => setShowDeleteConfirm(false)}
                            className="px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary text-xs hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Leave project — non-owner members only */}
          {!isOwner && isMember && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-novaArc-elements-textPrimary">Leave project</p>
                  <p className="text-xs text-novaArc-elements-textSecondary">Remove yourself from this project.</p>
                </div>
                {!showLeaveConfirm ? (
                  <button
                    type="button"
                    onClick={() => setShowLeaveConfirm(true)}
                    className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-400 text-xs hover:bg-red-500/10 transition-colors"
                  >
                    Leave
                  </button>
                ) : (
                  <div className="flex gap-2">
                    <Form method="post">
                      <input type="hidden" name="intent" value="leave" />
                      <button
                        type="submit"
                        disabled={isSubmitting}
                        className="px-3 py-1.5 rounded-lg bg-red-500 text-white text-xs font-medium disabled:opacity-50 hover:bg-red-600 transition-colors"
                      >
                        Confirm leave
                      </button>
                    </Form>
                    <button
                      type="button"
                      onClick={() => setShowLeaveConfirm(false)}
                      className="px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary text-xs hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: activity */}
        <div>
          <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5">
            <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary mb-4">Activity</h2>
            {activity.length === 0 ? (
              <p className="text-xs text-novaArc-elements-textSecondary">No activity yet.</p>
            ) : (
              <div className="flex flex-col gap-3">
                {activity.map((item) => (
                  <div key={item.id} className="flex items-start gap-2.5">
                    <div
                      className={classNames(
                        ACTIVITY_ICONS[item.type] ?? ACTIVITY_ICONS.default,
                        'w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-novaArc-elements-textSecondary',
                      )}
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-novaArc-elements-textPrimary leading-snug">
                        <span className="font-medium">{item.actor}</span>{' '}
                        {item.type.replace(/_/g, ' ')}
                      </p>
                      <p className="text-[11px] text-novaArc-elements-textSecondary mt-0.5" suppressHydrationWarning>
                        {timeAgo(item.createdAt)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
