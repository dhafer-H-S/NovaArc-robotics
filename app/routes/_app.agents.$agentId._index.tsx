/**
 * _app.agents.$agentId.tsx — Agent detail (/agents/:agentId)
 *
 * Shows the agent's identity, skills, permissions, and assigned projects, with
 * entry points to chat with it (P3), run it in a live browser (P5), edit, or
 * delete it.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, useLoaderData, useNavigate, useRevalidator } from '@remix-run/react';
import { useState } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import {
  getAgent,
  listAgentProjectIds,
  listAssignableProjects,
  listAgentRuns,
  isAgentPinned,
} from '~/lib/agents/service';
import { getSkillMeta } from '~/lib/agents/skills-catalog';

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  let user;
  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }

  const agentId = params.agentId;
  if (!agentId) throw redirect('/agents');

  const agent = await getAgent(env, agentId, user.id);
  if (!agent) throw redirect('/agents');

  const [assignedProjectIds, projects, runs, pinned] = await Promise.all([
    listAgentProjectIds(env, agentId, user.id).catch(() => []),
    listAssignableProjects(env, user.id).catch(() => []),
    listAgentRuns(env, agentId, user.id, 10).catch(() => []),
    isAgentPinned(env, agentId, user.id).catch(() => false),
  ]);

  return json({
    agent,
    assignedProjectIds,
    projects,
    pinned,
    runs: runs.map((r) => ({
      id: r.id,
      goal: r.goal,
      status: r.status,
      createdAt: r.created_at,
      error: r.error_message,
    })),
  });
}

function AgentAvatar({ avatar, className = '' }: { avatar: string; className?: string }) {
  if (avatar.startsWith('i-')) {
    return <div className={`${avatar} ${className}`} />;
  }

  return <span className={className}>{avatar}</span>;
}

export default function AgentDetail() {
  const { agent, assignedProjectIds: loadedIds, projects: loadedProjects, runs, pinned } = useLoaderData<typeof loader>();
  const assignedProjectIds = loadedIds.filter((id) => id !== null);
  const projects = loadedProjects.filter((p) => p !== null);
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const [deleting, setDeleting] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [pickProjectId, setPickProjectId] = useState('');
  const [pinBusy, setPinBusy] = useState(false);

  const handleDelete = async () => {
    if (!confirm(`Delete "${agent.name}"? This cannot be undone.`)) return;

    setDeleting(true);
    const res = await fetch(`/api/agents/${agent.id}`, { method: 'DELETE' });

    if (res.ok) {
      navigate('/agents');
    } else {
      setDeleting(false);
      alert('Failed to delete agent.');
    }
  };

  const togglePin = async () => {
    setPinBusy(true);
    await fetch(`/api/agents/${agent.id}/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intent: pinned ? 'unpin' : 'pin' }),
    }).catch(() => null);
    setPinBusy(false);
    revalidator.revalidate();
  };

  const assignedSet = new Set(assignedProjectIds);
  const unassignedProjects = projects.filter((p) => !assignedSet.has(p.id));
  const projectTitle = (id: string) => projects.find((p) => p.id === id)?.title ?? id;

  const handleAssign = async () => {
    if (!pickProjectId || assigning) return;

    setAssigning(true);
    await fetch(`/api/agents/${agent.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intent: 'assign', projectId: pickProjectId }),
    }).catch(() => null);
    setAssigning(false);
    setPickProjectId('');
    revalidator.revalidate();
  };

  const handleUnassign = async (projectId: string) => {
    await fetch(`/api/agents/${agent.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intent: 'unassign', projectId }),
    }).catch(() => null);
    revalidator.revalidate();
  };

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 px-6 py-10">
      <div className="max-w-3xl mx-auto">
        <Link
          to="/agents"
          className="inline-flex items-center gap-1.5 text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary mb-6"
        >
          <div className="i-ph:arrow-left-bold w-4 h-4" />
          Agents
        </Link>

        <div className="flex items-start gap-4 mb-8">
          <div className="flex-shrink-0 w-14 h-14 rounded-xl bg-novaArc-elements-background-depth-3 flex items-center justify-center text-accent text-2xl">
            <AgentAvatar avatar={agent.avatar} className="w-7 h-7" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-semibold text-novaArc-elements-textPrimary">{agent.name}</h1>
            <p className="text-sm text-novaArc-elements-textSecondary mt-1">
              {agent.description || 'No description yet.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 mb-8">
          <Link
            to={`/agents/${agent.id}/chat`}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors"
          >
            <div className="i-ph:chat-circle-dots-bold w-4 h-4" />
            Chat
          </Link>
          {agent.requiresBrowser && (
            <Link
              to={`/agents/${agent.id}/run`}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary text-sm font-medium hover:bg-novaArc-elements-background-depth-2 transition-colors"
            >
              <div className="i-ph:globe-bold w-4 h-4" />
              Run in browser
            </Link>
          )}
          <Link
            to={`/agents/${agent.id}/edit`}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary text-sm font-medium hover:bg-novaArc-elements-background-depth-2 transition-colors"
          >
            <div className="i-ph:pencil-simple-bold w-4 h-4" />
            Edit
          </Link>
          <button
            onClick={togglePin}
            disabled={pinBusy}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary text-sm font-medium hover:bg-novaArc-elements-background-depth-2 transition-colors disabled:opacity-50"
          >
            <div className={`${pinned ? 'i-ph:push-pin-fill text-accent' : 'i-ph:push-pin-bold'} w-4 h-4`} />
            {pinned ? 'Pinned' : 'Pin to nav'}
          </button>
          <button
            onClick={handleDelete}
            disabled={deleting}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-novaArc-elements-icon-error text-sm font-medium hover:bg-novaArc-elements-background-depth-2 transition-colors disabled:opacity-50"
          >
            <div className="i-ph:trash-bold w-4 h-4" />
            Delete
          </button>
        </div>

        <Section title="Purpose">
          <p className="text-sm text-novaArc-elements-textSecondary whitespace-pre-wrap">
            {agent.purpose || 'Not specified.'}
          </p>
        </Section>

        <Section title="Skills">
          {agent.skills.length === 0 ? (
            <p className="text-sm text-novaArc-elements-textTertiary">No skills yet.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {agent.skills.map((s) => {
                const meta = getSkillMeta(s.id);
                if (!meta) return null;

                return (
                  <span
                    key={s.id}
                    className="inline-flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-lg bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary"
                  >
                    <div className={`${meta.icon} w-4 h-4 text-accent`} />
                    {meta.label}
                  </span>
                );
              })}
            </div>
          )}
        </Section>

        <Section title="Instructions">
          <p className="text-sm text-novaArc-elements-textSecondary whitespace-pre-wrap">
            {agent.instructions || 'Using default behavior.'}
          </p>
        </Section>

        <Section title="Assigned projects">
          <p className="text-xs text-novaArc-elements-textTertiary mb-3">
            Assign this agent to a project to select it in that project's builder chat.
          </p>

          {assignedProjectIds.length > 0 && (
            <ul className="space-y-1.5 mb-4">
              {assignedProjectIds.map((pid) => (
                <li
                  key={pid}
                  className="flex items-center justify-between gap-3 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-3 py-2"
                >
                  <Link to={`/projects/${pid}`} className="text-sm text-accent hover:underline truncate">
                    {projectTitle(pid)}
                  </Link>
                  <button
                    onClick={() => handleUnassign(pid)}
                    className="flex-shrink-0 text-xs text-novaArc-elements-textTertiary hover:text-novaArc-elements-icon-error"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}

          {unassignedProjects.length > 0 ? (
            <div className="flex items-center gap-2">
              <select
                value={pickProjectId}
                onChange={(e) => setPickProjectId(e.target.value)}
                className="flex-1 px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm outline-none focus:border-accent"
              >
                <option value="">Select a project…</option>
                {unassignedProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
              <button
                onClick={handleAssign}
                disabled={!pickProjectId || assigning}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 disabled:opacity-50"
              >
                {assigning ? <div className="i-svg-spinners:90-ring-with-bg w-4 h-4" /> : <div className="i-ph:plus-bold w-4 h-4" />}
                Assign
              </button>
            </div>
          ) : (
            projects.length === 0 && (
              <p className="text-sm text-novaArc-elements-textTertiary">
                You have no app projects yet. Create a project first, then assign this agent to it.
              </p>
            )
          )}
        </Section>

        {agent.requiresBrowser && (
          <Section title="Recent browser runs">
            {runs.length === 0 ? (
              <p className="text-sm text-novaArc-elements-textTertiary">
                No runs yet. Start one from{' '}
                <Link to={`/agents/${agent.id}/run`} className="text-accent hover:underline">
                  Run in browser
                </Link>
                .
              </p>
            ) : (
              <ul className="space-y-1.5">
                {runs.map((r) => (
                  <li
                    key={r.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-3 py-2"
                  >
                    <span className="text-sm text-novaArc-elements-textPrimary truncate min-w-0">
                      {r.goal || 'Untitled run'}
                    </span>
                    <RunStatusBadge status={r.status} />
                  </li>
                ))}
              </ul>
            )}
          </Section>
        )}
      </div>
    </div>
  );
}

function RunStatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    running: { label: 'Running', cls: 'text-accent' },
    awaiting_user: { label: 'Waiting', cls: 'text-amber-500' },
    paused: { label: 'Paused', cls: 'text-novaArc-elements-textSecondary' },
    done: { label: 'Done', cls: 'text-green-500' },
    failed: { label: 'Failed', cls: 'text-novaArc-elements-icon-error' },
    queued: { label: 'Queued', cls: 'text-novaArc-elements-textTertiary' },
  };
  const s = map[status] ?? { label: status, cls: 'text-novaArc-elements-textTertiary' };

  return <span className={`flex-shrink-0 text-xs font-medium ${s.cls}`}>{s.label}</span>;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-6">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-novaArc-elements-textTertiary mb-2">
        {title}
      </h2>
      {children}
    </div>
  );
}
