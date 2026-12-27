/**
 * _app.projects.$id.env.tsx — Environment Variables tab (route: /projects/:id/env)
 *
 * Owner-only: lists, adds, edits, and deletes env vars for this project.
 * Data is stored in `project_env_vars` and also written to the .env file in the WebContainer.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useActionData, useFetcher, useLoaderData } from '@remix-run/react';
import { useState } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne, queryMany, execute, newId } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';

interface EnvVar {
  id: string;
  key: string;
  value: string;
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

  const project = await queryOne<{ id: string; owner_user_id: string }>(
    env.DB,
    `SELECT id, owner_user_id FROM projects WHERE id = ? AND status != 'deleted'`,
    projectId,
  );
  if (!project) throw new Response('Not found', { status: 404 });
  if (project.owner_user_id !== user.id) throw new Response('Forbidden', { status: 403 });

  const vars = await queryMany<EnvVar>(
    env.DB,
    `SELECT id, key, value, created_at FROM project_env_vars WHERE project_id = ? ORDER BY key ASC`,
    projectId,
  );

  return json({ vars, isOwner: true });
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
  const intent = fd.get('intent') as string;

  if (intent === 'upsert') {
    const key = String(fd.get('key') ?? '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const value = String(fd.get('value') ?? '');

    if (!key) return json({ error: 'Key is required' }, { status: 400 });
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) {
      return json({ error: 'Key must be uppercase letters, digits, and underscores' }, { status: 400 });
    }

    const existing = await queryOne<{ id: string }>(
      env.DB,
      `SELECT id FROM project_env_vars WHERE project_id = ? AND key = ?`,
      projectId, key,
    );

    if (existing) {
      await execute(env.DB,
        `UPDATE project_env_vars SET value = ?, updated_at = datetime('now') WHERE id = ?`,
        value, existing.id,
      );
    } else {
      await execute(env.DB,
        `INSERT INTO project_env_vars (id, project_id, key, value, created_at, updated_at) VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))`,
        newId('ev'), projectId, key, value,
      );
    }
    return json({ ok: true, action: existing ? 'updated' : 'created' });
  }

  if (intent === 'delete') {
    const key = String(fd.get('key') ?? '').trim();
    if (!key) return json({ error: 'Key is required' }, { status: 400 });
    await execute(env.DB,
      `DELETE FROM project_env_vars WHERE project_id = ? AND key = ?`,
      projectId, key,
    );
    return json({ ok: true, action: 'deleted' });
  }

  return json({ error: 'Unknown intent' }, { status: 400 });
}

// ── Component ──────────────────────────────────────────────────────────────────

export default function EnvVarsTab() {
  const { vars } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const fetcher = useFetcher();

  const [showAdd, setShowAdd] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [showValues, setShowValues] = useState<Record<string, boolean>>({});

  const isAdding = fetcher.state === 'submitting' && fetcher.formData?.get('intent') === 'upsert';

  function handleDelete(key: string) {
    if (!confirm(`Delete env var "${key}"? This cannot be undone.`)) return;
    const fd = new FormData();
    fd.set('intent', 'delete');
    fd.set('key', key);
    fetcher.submit(fd, { method: 'post' });
  }

  function handleEdit(v: EnvVar) {
    setEditingId(v.id);
    setEditValue(v.value);
  }

  function handleSaveEdit(key: string) {
    const fd = new FormData();
    fd.set('intent', 'upsert');
    fd.set('key', key);
    fd.set('value', editValue);
    fetcher.submit(fd, { method: 'post' });
    setEditingId(null);
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-novaArc-elements-textPrimary">Environment Variables</h2>
          <p className="text-sm text-novaArc-elements-textSecondary mt-0.5">
            Injected as process.env in your project. Only you (the owner) can read or change these.
          </p>
        </div>
        <button
          onClick={() => { setShowAdd(true); setNewKey(''); setNewValue(''); }}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors"
        >
          <div className="i-ph:plus-bold w-4 h-4" />
          Add variable
        </button>
      </div>

      {/* Add form */}
      {showAdd && (
        <fetcher.Form
          method="post"
          className="flex flex-col sm:flex-row gap-3 p-4 rounded-xl border border-accent/30 bg-novaArc-elements-background-depth-2"
          onSubmit={() => { setShowAdd(false); setNewKey(''); setNewValue(''); }}
        >
          <input type="hidden" name="intent" value="upsert" />
          <input
            name="key"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value.toUpperCase())}
            placeholder="KEY_NAME"
            className="flex-1 px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-sm font-mono text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60"
            autoFocus
            required
          />
          <input
            name="value"
            value={newValue}
            onChange={(e) => setNewValue(e.target.value)}
            placeholder="value"
            className="flex-1 px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-sm font-mono text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60"
            required
          />
          <div className="flex gap-2">
            <button type="submit" disabled={isAdding}
              className="px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors disabled:opacity-50">
              {isAdding ? 'Saving…' : 'Save'}
            </button>
            <button type="button" onClick={() => setShowAdd(false)}
              className="px-4 py-2 rounded-lg border border-novaArc-elements-borderColor text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors">
              Cancel
            </button>
          </div>
        </fetcher.Form>
      )}

      {'error' in (actionData ?? {}) && (
        <p className="text-sm text-red-400">{(actionData as { error: string }).error}</p>
      )}

      {/* Vars list */}
      {vars.length === 0 ? (
        <div className="text-center py-12 text-novaArc-elements-textSecondary">
          <div className="i-ph:lock-key mx-auto w-8 h-8 mb-3 opacity-30" />
          <p className="text-sm">No environment variables yet.</p>
          <p className="text-xs mt-1">Add your first variable above.</p>
        </div>
      ) : (
        <div className="divide-y divide-novaArc-elements-borderColor border border-novaArc-elements-borderColor rounded-xl overflow-hidden">
          {vars.map((v) => (
            <div key={v.id} className="flex items-center gap-3 px-4 py-3 bg-novaArc-elements-background-depth-2">
              <code className="text-sm font-mono text-accent flex-shrink-0 w-48 truncate">{v.key}</code>
              <div className="flex-1 min-w-0">
                {editingId === v.id ? (
                  <div className="flex gap-2">
                    <input
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      className="flex-1 px-2 py-1 rounded border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-xs font-mono text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60"
                      autoFocus
                    />
                    <button onClick={() => handleSaveEdit(v.key)}
                      className="px-2 py-1 rounded bg-accent text-white text-xs font-medium hover:bg-accent/90 transition-colors">
                      Save
                    </button>
                    <button onClick={() => setEditingId(null)}
                      className="px-2 py-1 rounded border border-novaArc-elements-borderColor text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors">
                      Cancel
                    </button>
                  </div>
                ) : (
                  <code className={classNames(
                    'text-xs font-mono text-novaArc-elements-textSecondary truncate block',
                    showValues[v.id] ? '' : 'blur-[3px] select-none',
                  )}>
                    {v.value}
                  </code>
                )}
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                <button
                  onClick={() => setShowValues((s) => ({ ...s, [v.id]: !s[v.id] }))}
                  className="p-1.5 rounded hover:bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
                  title={showValues[v.id] ? 'Hide value' : 'Show value'}
                >
                  <div className={showValues[v.id] ? 'i-ph:eye-slash w-4 h-4' : 'i-ph:eye w-4 h-4'} />
                </button>
                <button
                  onClick={() => handleEdit(v)}
                  className="p-1.5 rounded hover:bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
                  title="Edit"
                >
                  <div className="i-ph:pencil-simple w-4 h-4" />
                </button>
                <button
                  onClick={() => handleDelete(v.key)}
                  className="p-1.5 rounded hover:bg-red-500/10 text-novaArc-elements-textSecondary hover:text-red-400 transition-colors"
                  title="Delete"
                >
                  <div className="i-ph:trash w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="text-xs text-novaArc-elements-textSecondary">
        Variables are encrypted at rest and only available in your project's runtime environment.
      </p>
    </div>
  );
}
