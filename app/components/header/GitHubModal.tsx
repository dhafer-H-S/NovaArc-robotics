import { useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { useStore } from '@nanostores/react';
import { currentProjectId } from '~/lib/stores/project';
import { classNames } from '~/utils/classNames';

interface GitHubModalProps {
  onClose: () => void;
}

type Phase = 'form' | 'pushing' | 'pulling' | 'done';

function getGitHubTokenFromStorage(): string {
  try { return localStorage.getItem('novaarc_gh_token') ?? ''; } catch { return ''; }
}
function setGitHubTokenInStorage(t: string) {
  try { localStorage.setItem('novaarc_gh_token', t); } catch { /* ignore */ }
}

export function GitHubModal({ onClose }: GitHubModalProps) {
  const projectId = useStore(currentProjectId);
  const [token, setToken] = useState('');
  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('main');
  const [phase, setPhase] = useState<Phase>('form');
  const [resultUrl, setResultUrl] = useState('');
  const [error, setError] = useState('');
  const [showToken, setShowToken] = useState(false);
  const tokenRef = useRef<HTMLInputElement>(null);

  // Load saved token/owner on mount
  useEffect(() => {
    const saved = getGitHubTokenFromStorage();
    if (saved) setToken(saved);
  }, []);

  // Derive owner/repo from last known push
  useEffect(() => {
    if (!projectId) return;
    try {
      const saved = localStorage.getItem(`novaarc_gh_repo_${projectId}`);
      if (saved) {
        const { owner: o, repo: r, branch: b } = JSON.parse(saved) as { owner: string; repo: string; branch: string };
        if (o) setOwner(o);
        if (r) setRepo(r);
        if (b) setBranch(b);
      }
    } catch { /* ignore */ }
  }, [projectId]);

  const savePrefs = () => {
    if (!projectId) return;
    setGitHubTokenInStorage(token);
    localStorage.setItem(`novaarc_gh_repo_${projectId}`, JSON.stringify({ owner, repo, branch }));
  };

  const handlePush = async () => {
    if (!projectId) { toast.error('No active project'); return; }
    if (!token.trim()) { tokenRef.current?.focus(); toast.error('GitHub token is required'); return; }
    if (!owner.trim() || !repo.trim()) { toast.error('Owner and repository name are required'); return; }

    setError('');
    setPhase('pushing');
    savePrefs();

    try {
      const res = await fetch(`/api/projects/${projectId}/github`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'push', token: token.trim(), owner: owner.trim(), repo: repo.trim(), branch }),
      });

      if (!res.ok) {
        const body = await res.json<{ error?: string }>().catch(() => ({ error: res.statusText }));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }

      const data = await res.json<{ url: string; filesCount: number }>();
      setResultUrl(data.url);
      setPhase('done');
      toast.success(`Pushed ${data.filesCount} files to GitHub`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Push failed');
      setPhase('form');
    }
  };

  const handlePull = async () => {
    if (!projectId) { toast.error('No active project'); return; }
    if (!token.trim() || !owner.trim() || !repo.trim()) {
      toast.error('Fill in token, owner, and repo first');
      return;
    }

    setError('');
    setPhase('pulling');
    savePrefs();

    try {
      const res = await fetch(`/api/projects/${projectId}/github`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pull', token: token.trim(), owner: owner.trim(), repo: repo.trim(), branch }),
      });

      if (!res.ok) {
        const body = await res.json<{ error?: string }>().catch(() => ({ error: res.statusText }));
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }

      const { filesWritten } = await res.json<{ filesWritten: number }>();
      setPhase('form');
      toast.success(`Pulled ${filesWritten} files from GitHub — reload the editor to see changes`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Pull failed');
      setPhase('form');
    }
  };

  const loading = phase === 'pushing' || phase === 'pulling';

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/50 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="relative w-full max-w-md mx-4 bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close */}
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-novaArc-elements-textTertiary hover:text-novaArc-elements-textPrimary i-ph:x text-xl transition-colors z-10"
        />

        {/* Header */}
        <div className="px-6 pt-6 pb-4 border-b border-novaArc-elements-borderColor">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-[#0d1117] border border-novaArc-elements-borderColor">
              <div className="i-ph:github-logo text-2xl text-white" />
            </div>
            <div>
              <h2 className="text-base font-bold text-novaArc-elements-textPrimary">GitHub Sync</h2>
              <p className="text-xs text-novaArc-elements-textSecondary">Push or pull project files</p>
            </div>
          </div>
        </div>

        <div className="p-6 space-y-4">
          {phase === 'done' ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-green-500">
                <div className="i-ph:check-circle text-xl" />
                <span className="text-sm font-medium">Pushed to GitHub!</span>
              </div>
              <a
                href={resultUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-sm text-novaArc-elements-item-contentAccent hover:underline"
              >
                <div className="i-ph:github-logo" />
                {resultUrl}
              </a>
              <div className="flex gap-2">
                <button
                  onClick={() => setPhase('form')}
                  className="flex-1 py-2 rounded-lg border border-novaArc-elements-borderColor text-sm text-novaArc-elements-textSecondary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                >
                  Push again
                </button>
                <button
                  onClick={onClose}
                  className="flex-1 py-2 rounded-lg bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text text-sm font-medium hover:opacity-90 transition-opacity"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Token */}
              <div>
                <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                  GitHub Personal Access Token
                  <a
                    href="https://github.com/settings/tokens/new?scopes=repo&description=NovaArc"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ml-1.5 text-novaArc-elements-item-contentAccent hover:underline"
                  >
                    (create one)
                  </a>
                </label>
                <div className="relative">
                  <input
                    ref={tokenRef}
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    type={showToken ? 'text' : 'password'}
                    placeholder="ghp_••••••••••••••••••••••••"
                    className="w-full px-3 py-2 pr-10 text-sm font-mono rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary placeholder-novaArc-elements-textTertiary focus:outline-none focus:border-novaArc-elements-item-contentAccent"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary"
                  >
                    <div className={classNames('text-base', showToken ? 'i-ph:eye-slash' : 'i-ph:eye')} />
                  </button>
                </div>
                <p className="text-xs text-novaArc-elements-textTertiary mt-1">
                  Token is saved locally in your browser. Never sent to our servers.
                </p>
              </div>

              {/* Owner / Repo */}
              <div className="flex gap-2">
                <div className="flex-1">
                  <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Owner</label>
                  <input
                    value={owner}
                    onChange={(e) => setOwner(e.target.value)}
                    placeholder="your-username"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary placeholder-novaArc-elements-textTertiary focus:outline-none focus:border-novaArc-elements-item-contentAccent"
                  />
                </div>
                <div className="flex-1">
                  <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Repository</label>
                  <input
                    value={repo}
                    onChange={(e) => setRepo(e.target.value)}
                    placeholder="my-project"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary placeholder-novaArc-elements-textTertiary focus:outline-none focus:border-novaArc-elements-item-contentAccent"
                  />
                </div>
              </div>

              {/* Branch */}
              <div>
                <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">Branch</label>
                <input
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="main"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary placeholder-novaArc-elements-textTertiary focus:outline-none focus:border-novaArc-elements-item-contentAccent"
                />
              </div>

              {/* Error */}
              {error && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/20">
                  <div className="i-ph:warning-circle text-red-400 text-base flex-shrink-0 mt-0.5" />
                  <p className="text-xs text-red-400">{error}</p>
                </div>
              )}

              {/* Actions */}
              <div className="flex gap-2 pt-1">
                <button
                  onClick={handlePull}
                  disabled={loading}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-lg border border-novaArc-elements-borderColor text-sm text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive disabled:opacity-40 transition-colors"
                >
                  {phase === 'pulling' ? (
                    <><div className="i-svg-spinners:90-ring-with-bg text-base" />Pulling…</>
                  ) : (
                    <><div className="i-ph:arrow-down text-base" />Pull</>
                  )}
                </button>
                <button
                  onClick={handlePush}
                  disabled={loading}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text text-sm font-semibold hover:opacity-90 disabled:opacity-40 transition-opacity"
                >
                  {phase === 'pushing' ? (
                    <><div className="i-svg-spinners:90-ring-with-bg text-base" />Pushing…</>
                  ) : (
                    <><div className="i-ph:arrow-up text-base" />Push</>
                  )}
                </button>
              </div>

              <p className="text-xs text-novaArc-elements-textTertiary text-center">
                Push sends your project files to GitHub. Pull overwrites local files from the repo.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
