/**
 * _app.projects.$id.github.tsx — GitHub Push/Pull tab (route: /projects/:id/github)
 *
 * Lets the project owner push files to or pull from a GitHub repository
 * using a Personal Access Token (PAT). The token is never stored server-side.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { useFetcher, useLoaderData } from '@remix-run/react';
import { useState } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';

// ── Loader ─────────────────────────────────────────────────────────────────────

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const projectId = params.id;
  if (!projectId) throw redirect('/projects');

  let user: { id: string };
  try { user = await requireAuth(request, env, requestId); }
  catch { throw redirect('/login'); }

  const project = await queryOne<{ id: string; owner_user_id: string; title: string }>(
    env.DB,
    `SELECT id, owner_user_id, title FROM projects WHERE id = ? AND status != 'deleted'`,
    projectId,
  );
  if (!project) throw new Response('Not found', { status: 404 });
  if (project.owner_user_id !== user.id) throw new Response('Forbidden', { status: 403 });

  return json({ projectId, projectName: project.title });
}

// ── Component ──────────────────────────────────────────────────────────────────

export default function GitHubTab() {
  const { projectId, projectName } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<{ ok?: boolean; url?: string; sha?: string; filesWritten?: number; error?: string }>();

  const [token, setToken] = useState('');
  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState(projectName.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, ''));
  const [branch, setBranch] = useState('main');
  const [action, setAction] = useState<'push' | 'pull'>('push');
  const [showToken, setShowToken] = useState(false);

  const isSubmitting = fetcher.state === 'submitting';
  const data = fetcher.data;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !owner || !repo) return;

    fetcher.submit(
      { action, token, owner, repo, branch },
      {
        method: 'post',
        action: `/api/projects/${projectId}/github`,
        encType: 'application/json',
      },
    );
  }

  return (
    <div className="space-y-6 max-w-xl">
      <div>
        <h2 className="text-lg font-semibold text-novaArc-elements-textPrimary">GitHub Integration</h2>
        <p className="text-sm text-novaArc-elements-textSecondary mt-0.5">
          Push your project files to a GitHub repository, or pull from one.
          Your token is sent directly to GitHub and is never stored.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Action selector */}
        <div className="flex rounded-lg overflow-hidden border border-novaArc-elements-borderColor">
          <button
            type="button"
            onClick={() => setAction('push')}
            className={`flex-1 py-2 text-sm font-medium transition-colors ${
              action === 'push'
                ? 'bg-accent text-white'
                : 'bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary'
            }`}
          >
            Push to GitHub
          </button>
          <button
            type="button"
            onClick={() => setAction('pull')}
            className={`flex-1 py-2 text-sm font-medium transition-colors ${
              action === 'pull'
                ? 'bg-accent text-white'
                : 'bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary'
            }`}
          >
            Pull from GitHub
          </button>
        </div>

        {/* GitHub PAT */}
        <div>
          <label className="block text-sm font-medium text-novaArc-elements-textPrimary mb-1.5">
            GitHub Personal Access Token
          </label>
          <div className="relative">
            <input
              type={showToken ? 'text' : 'password'}
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
              className="w-full px-3 py-2 pr-10 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm font-mono text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60"
              required
              autoComplete="off"
            />
            <button
              type="button"
              onClick={() => setShowToken((s) => !s)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
            >
              <div className={showToken ? 'i-ph:eye-slash w-4 h-4' : 'i-ph:eye w-4 h-4'} />
            </button>
          </div>
          <p className="text-xs text-novaArc-elements-textSecondary mt-1">
            Needs <code className="font-mono">repo</code> scope.{' '}
            <a
              href="https://github.com/settings/tokens/new?scopes=repo&description=NovaArc"
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent hover:underline"
            >
              Create token →
            </a>
          </p>
        </div>

        {/* Owner */}
        <div>
          <label className="block text-sm font-medium text-novaArc-elements-textPrimary mb-1.5">
            GitHub Username or Org
          </label>
          <input
            type="text"
            value={owner}
            onChange={(e) => setOwner(e.target.value)}
            placeholder="octocat"
            className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60"
            required
          />
        </div>

        {/* Repo */}
        <div>
          <label className="block text-sm font-medium text-novaArc-elements-textPrimary mb-1.5">
            Repository Name
          </label>
          <input
            type="text"
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            placeholder="my-project"
            className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm font-mono text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60"
            required
          />
          <p className="text-xs text-novaArc-elements-textSecondary mt-1">
            {action === 'push'
              ? 'Will be created if it does not exist.'
              : 'Must already exist.'}
          </p>
        </div>

        {/* Branch */}
        <div>
          <label className="block text-sm font-medium text-novaArc-elements-textPrimary mb-1.5">
            Branch
          </label>
          <input
            type="text"
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            placeholder="main"
            className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm font-mono text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60"
          />
        </div>

        {/* Submit */}
        <button
          type="submit"
          disabled={isSubmitting || !token || !owner || !repo}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <div className="i-ph:github-logo w-4 h-4" />
          {isSubmitting
            ? action === 'push' ? 'Pushing…' : 'Pulling…'
            : action === 'push' ? 'Push to GitHub' : 'Pull from GitHub'}
        </button>
      </form>

      {/* Result */}
      {data && (
        <div className={`p-4 rounded-xl border text-sm ${
          data.error
            ? 'border-red-500/30 bg-red-500/5 text-red-400'
            : 'border-green-500/30 bg-green-500/5 text-green-400'
        }`}>
          {data.error ? (
            <p>{data.error}</p>
          ) : data.url ? (
            <p>
              Pushed successfully!{' '}
              <a href={data.url} target="_blank" rel="noopener noreferrer" className="underline">
                View on GitHub →
              </a>
            </p>
          ) : (
            <p>{data.filesWritten ?? 0} files pulled from GitHub.</p>
          )}
        </div>
      )}

      <div className="p-4 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2">
        <p className="text-xs font-medium text-novaArc-elements-textPrimary mb-1">Security note</p>
        <p className="text-xs text-novaArc-elements-textSecondary">
          Your GitHub token is transmitted directly to GitHub's API and is never logged or persisted by NovaArc.
          Use a fine-grained token scoped to only the repositories you need.
        </p>
      </div>
    </div>
  );
}
