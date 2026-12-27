/**
 * _app.projects.$id.checkpoints.tsx — Checkpoints tab (route: /projects/:id/checkpoints)
 *
 * Lists saved checkpoints for the project. Owner or editors can create/restore.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { useFetcher, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne, queryMany, execute, newId } from '~/lib/db/client';

interface Checkpoint {
  id: string;
  label: string;
  message_count: number;
  created_at: string;
}

// ── Loader ─────────────────────────────────────────────────────────────────────

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const projectId = params.id;
  if (!projectId) throw redirect('/projects');

  let user: { id: string };
  try { user = await requireAuth(request, env, requestId); }
  catch { throw redirect('/login'); }

  // Must be owner or accepted member
  const project = await queryOne<{ id: string; owner_user_id: string }>(
    env.DB,
    `SELECT id, owner_user_id FROM projects WHERE id = ? AND status != 'deleted'`,
    projectId,
  );
  if (!project) throw new Response('Not found', { status: 404 });

  const isOwner = project.owner_user_id === user.id;
  if (!isOwner) {
    const member = await queryOne<{ role: string }>(
      env.DB,
      `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ? AND invite_status = 'accepted'`,
      projectId, user.id,
    );
    if (!member) throw new Response('Forbidden', { status: 403 });
  }

  const checkpoints = await queryMany<Checkpoint>(
    env.DB,
    `SELECT id, label, message_count, created_at FROM project_checkpoints WHERE project_id = ? ORDER BY created_at DESC LIMIT 20`,
    projectId,
  );

  return json({ checkpoints, isOwner, projectId });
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

  const fd = await request.formData();
  const intent = fd.get('intent') as string;

  if (intent === 'create') {
    const label = String(fd.get('label') ?? '').trim() || `Checkpoint ${new Date().toLocaleDateString()}`;

    const project = await queryOne<{
      id: string;
      owner_user_id: string;
      files_r2_key: string | null;
      files_json: string | null;
      messages_r2_key: string | null;
    }>(
      env.DB,
      `SELECT id, owner_user_id, files_r2_key, files_json, messages_r2_key FROM projects WHERE id = ? AND status != 'deleted'`,
      projectId,
    );
    if (!project) return json({ error: 'Not found' }, { status: 404 });

    const isOwner = project.owner_user_id === user.id;
    if (!isOwner) {
      const member = await queryOne<{ role: string }>(
        env.DB,
        `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ? AND invite_status = 'accepted'`,
        projectId, user.id,
      );
      if (!member || member.role === 'viewer') return json({ error: 'Forbidden' }, { status: 403 });
    }

    // Resolve the project's current file snapshot (R2 primary, legacy D1 blob fallback).
    // A checkpoint MUST capture a real snapshot — project_checkpoints.r2_key is NOT NULL.
    let files: Record<string, string> | null = null;
    try {
      if (project.files_r2_key) {
        const obj = await env.R2.get(project.files_r2_key);
        if (obj) files = await obj.json<Record<string, string>>();
      } else if (project.files_json) {
        files = JSON.parse(project.files_json);
      }
    } catch (err) {
      console.error(`[Checkpoints] failed to read file snapshot for ${projectId}:`, err);
    }

    if (!files || Object.keys(files).length === 0) {
      return json(
        { error: 'Nothing to checkpoint yet — open the project and make a change first.' },
        { status: 400 },
      );
    }

    // Derive message count from the saved message snapshot. There is no
    // chat_messages table — messages live in R2 at projects/{id}/messages.json.
    let messageCount = 0;
    try {
      if (project.messages_r2_key) {
        const obj = await env.R2.get(project.messages_r2_key);
        if (obj) {
          const msgs = await obj.json<unknown[]>();
          if (Array.isArray(msgs)) messageCount = msgs.length;
        }
      }
    } catch (err) {
      console.error(`[Checkpoints] failed to read message snapshot for ${projectId}:`, err);
    }

    const ckId = newId('ck');
    const r2Key = `projects/${projectId}/checkpoints/${ckId}/files.json`;

    // Persist the snapshot to R2 so the checkpoint is restorable.
    await env.R2.put(r2Key, JSON.stringify(files), {
      httpMetadata: { contentType: 'application/json' },
      customMetadata: { projectId, checkpointId: ckId, savedAt: new Date().toISOString() },
    });

    // Prune oldest if over cap — and delete its R2 object so storage doesn't leak.
    const count = await queryOne<{ cnt: number }>(
      env.DB,
      `SELECT COUNT(*) as cnt FROM project_checkpoints WHERE project_id = ?`,
      projectId,
    );
    if ((count?.cnt ?? 0) >= 20) {
      const oldest = await queryOne<{ id: string; r2_key: string }>(
        env.DB,
        `SELECT id, r2_key FROM project_checkpoints WHERE project_id = ? ORDER BY created_at ASC LIMIT 1`,
        projectId,
      );
      if (oldest) {
        await env.R2.delete(oldest.r2_key).catch(() => undefined);
        await execute(env.DB, `DELETE FROM project_checkpoints WHERE id = ?`, oldest.id);
      }
    }

    await execute(env.DB,
      `INSERT INTO project_checkpoints (id, project_id, label, r2_key, message_count, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))`,
      ckId, projectId, label, r2Key, messageCount,
    );

    return json({ ok: true, id: ckId });
  }

  if (intent === 'delete') {
    const ckId = String(fd.get('checkpointId') ?? '');
    if (!ckId) return json({ error: 'Missing checkpoint id' }, { status: 400 });

    const project = await queryOne<{ owner_user_id: string }>(
      env.DB,
      `SELECT owner_user_id FROM projects WHERE id = ? AND status != 'deleted'`,
      projectId,
    );
    if (!project || project.owner_user_id !== user.id) {
      return json({ error: 'Forbidden' }, { status: 403 });
    }

    await execute(env.DB,
      `DELETE FROM project_checkpoints WHERE id = ? AND project_id = ?`,
      ckId, projectId,
    );
    return json({ ok: true });
  }

  return json({ error: 'Unknown intent' }, { status: 400 });
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function formatDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

// ── Component ──────────────────────────────────────────────────────────────────

export default function CheckpointsTab() {
  const { checkpoints, isOwner, projectId } = useLoaderData<typeof loader>();
  const fetcher = useFetcher();

  const isCreating = fetcher.state === 'submitting' && fetcher.formData?.get('intent') === 'create';

  function handleDelete(ckId: string, label: string) {
    if (!confirm(`Delete checkpoint "${label}"?`)) return;
    const fd = new FormData();
    fd.set('intent', 'delete');
    fd.set('checkpointId', ckId);
    fetcher.submit(fd, { method: 'post' });
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-novaArc-elements-textPrimary">Checkpoints</h2>
          <p className="text-sm text-novaArc-elements-textSecondary mt-0.5">
            Save a snapshot of your project state. Up to 20 checkpoints are kept.
          </p>
        </div>
        <fetcher.Form method="post" className="flex items-center gap-2 flex-shrink-0">
          <input type="hidden" name="intent" value="create" />
          <input
            name="label"
            placeholder="Checkpoint label (optional)"
            className="px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60 w-56"
          />
          <button
            type="submit"
            disabled={isCreating}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <div className="i-ph:flag-banner-bold w-4 h-4" />
            {isCreating ? 'Saving…' : 'Save checkpoint'}
          </button>
        </fetcher.Form>
      </div>

      {checkpoints.length === 0 ? (
        <div className="text-center py-12 text-novaArc-elements-textSecondary">
          <div className="i-ph:clock-counter-clockwise mx-auto w-8 h-8 mb-3 opacity-30" />
          <p className="text-sm">No checkpoints yet.</p>
          <p className="text-xs mt-1">Save a checkpoint above to bookmark the current project state.</p>
        </div>
      ) : (
        <div className="divide-y divide-novaArc-elements-borderColor border border-novaArc-elements-borderColor rounded-xl overflow-hidden">
          {checkpoints.map((ck) => (
            <div key={ck.id} className="flex items-center gap-4 px-4 py-3 bg-novaArc-elements-background-depth-2">
              <div className="i-ph:flag-banner w-4 h-4 text-accent flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-novaArc-elements-textPrimary truncate">{ck.label}</p>
                <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">
                  {ck.message_count} messages · {formatDate(ck.created_at)}
                </p>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                {/* Restore runs inside the WebContainer session — open the project,
                    then use checkpoint restore from the chat interface. */}
                <a
                  href={`/chat/${projectId}`}
                  className="px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
                >
                  Open to restore
                </a>
                {isOwner && (
                  <button
                    onClick={() => handleDelete(ck.id, ck.label)}
                    className="p-1.5 rounded hover:bg-red-500/10 text-novaArc-elements-textSecondary hover:text-red-400 transition-colors"
                    title="Delete checkpoint"
                  >
                    <div className="i-ph:trash w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
