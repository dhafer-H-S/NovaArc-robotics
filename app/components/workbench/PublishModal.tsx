import { useEffect, useState } from 'react';
import { collectProjectFiles } from '~/lib/persistence';
import { workbenchStore } from '~/lib/stores/workbench';
import { classNames } from '~/utils/classNames';
import { MarketplaceSubmitModal } from './MarketplaceSubmitModal';

interface PublishModalProps {
  onClose: () => void;
  planTier?: 'free' | 'pro' | 'teams' | 'enterprise' | 'demo';
}

type Visibility = 'public' | 'private';
type PublishPhase = 'idle' | 'building' | 'uploading' | 'done' | 'error';

const CAN_PRIVATE: Array<PublishModalProps['planTier']> = ['teams', 'enterprise', 'demo'];

/** Extract project ID from pathname like /chat/p_xxxx */
function getProjectId(): string | null {
  const parts = window.location.pathname.split('/');
  const id = parts[parts.length - 1];
  return id && id.startsWith('p_') ? id : null;
}

/** Read a streaming exec response and return the final stdout text + exit code */
async function runExec(
  projectId: string,
  command: string,
  onChunk: (line: string) => void,
  opts: { coldStartRetries?: number } = {},
): Promise<{ output: string; exitCode: number }> {
  const maxColdRetries = opts.coldStartRetries ?? 0;

  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`/api/container/${projectId}/exec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command }),
    });

    // Cloudflare timeout — treat as exit 0 (build may have completed)
    if (res.status === 524 || res.status === 502) {
      return { output: '', exitCode: 0 };
    }

    if (!res.ok || !res.body) {
      // Container cold / not yet reachable (e.g. 503 while it boots). Wait and retry.
      if (attempt < maxColdRetries) {
        onChunk(`Container warming up… (attempt ${attempt + 2})`);
        await new Promise((r) => setTimeout(r, 6000));
        continue;
      }
      throw new Error(`exec request failed: ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let partialLine = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      buffer += chunk;
      partialLine += chunk;

      // Flush complete lines to the log in real-time
      const lines = partialLine.split('\n');
      partialLine = lines.pop() ?? '';
      lines.forEach((l) => l.trim() && onChunk(l.trim()));
    }

    // Flush remaining partial line
    if (partialLine.trim()) onChunk(partialLine.trim());

    // The container agent ends output with "[exit N]". If that marker is absent
    // AND the body is empty / a short JSON envelope (e.g. "{}"), the request never
    // reached the agent — the container was cold/asleep and the framework answered.
    // Warm up and retry instead of reporting a spurious build failure.
    const exitMatch = buffer.match(/\[exit (\d+)\]\s*$/);
    if (!exitMatch) {
      const trimmed = buffer.trim();
      const looksColdStart =
        trimmed === '' || trimmed === '{}' || (/^\{[\s\S]*\}$/.test(trimmed) && trimmed.length < 200);
      if (looksColdStart && attempt < maxColdRetries) {
        onChunk('Container is starting — retrying…');
        await new Promise((r) => setTimeout(r, 6000));
        continue;
      }
    }

    const exitCode = exitMatch ? parseInt(exitMatch[1], 10) : -1;
    const output = exitMatch ? buffer.slice(0, exitMatch.index).trim() : buffer.trim();

    return { output, exitCode };
  }
}

/**
 * Writes the current project source files into the container before building.
 * Publishing can run against a cold/slept container that has lost its in-memory
 * filesystem; re-syncing guarantees `npm run build` always sees the latest source
 * even on a freshly cold-started container. Text source files only (assets are
 * external /asset/:id URLs and never live in the editor store).
 */
async function syncFilesToContainer(
  projectId: string,
  files: Record<string, string>,
  onChunk: (line: string) => void,
): Promise<void> {
  const entries = Object.entries(files);
  if (entries.length === 0) return;

  onChunk(`Syncing ${entries.length} source file(s) to the build environment…`);

  const BATCH = 8;
  for (let i = 0; i < entries.length; i += BATCH) {
    const batch = entries.slice(i, i + BATCH);
    await Promise.allSettled(
      batch.map(([absPath, content]) => {
        const rel = absPath.replace(/^\/workspace\/project\//, '').replace(/^\/+/, '');
        if (!rel) return Promise.resolve();
        return fetch(`/api/container/${projectId}/file?path=${encodeURIComponent('/' + rel)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          body: content,
        });
      }),
    );
  }
}


/** Run the collect-files script and return base64-encoded dist files */
async function collectDistFiles(
  projectId: string,
  onChunk: (line: string) => void,
): Promise<Record<string, string>> {
  const script = [
    "const fs=require('fs'),p=require('path');",
    "const dist='/workspace/project/dist';",
    "if(!fs.existsSync(dist)){process.stderr.write('No dist dir');process.exit(1);}",
    "function walk(d,b,a){a=a||{};fs.readdirSync(d).forEach(function(f){",
    "var fp=p.join(d,f),rel=p.join(b,f);",
    "fs.statSync(fp).isFile()?a[rel]=fs.readFileSync(fp).toString('base64'):walk(fp,rel,a);",
    "});return a;}",
    "process.stdout.write(JSON.stringify(walk(dist,'')));",
  ].join('');

  // Base64-encode the script so it contains zero shell-special characters,
  // then decode and eval it inside Node — no quoting issues at all.
  const b64 = btoa(script);
  const command = `node -e "eval(Buffer.from('${b64}','base64').toString())"`;

  const { output, exitCode } = await runExec(projectId, command, onChunk, { coldStartRetries: 3 });

  if (exitCode !== 0) throw new Error('Failed to collect built files');

  const jsonStart = output.indexOf('{');
  if (jsonStart === -1) throw new Error('No file data in build output');

  return JSON.parse(output.slice(jsonStart)) as Record<string, string>;
}

export function PublishModal({ onClose, planTier = 'free' }: PublishModalProps) {
  const canPrivate = CAN_PRIVATE.includes(planTier);
  const [visibility, setVisibility] = useState<Visibility>('public');
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [phase, setPhase] = useState<PublishPhase>('idle');
  const [publishedUrl, setPublishedUrl] = useState('');
  const [publishedAt, setPublishedAt] = useState<string>('');
  const [buildLog, setBuildLog] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');
  const [buildNotes, setBuildNotes] = useState<string[]>([]);
  const [notesOpen, setNotesOpen] = useState(false);

  // Access code state
  const [accessProtected, setAccessProtected] = useState(false);
  const [accessCode, setAccessCode] = useState<string | null>(null);
  const [codeCopied, setCodeCopied] = useState(false);
  const [codeLoading, setCodeLoading] = useState(false);

  const [marketplaceOpen, setMarketplaceOpen] = useState(false);

  const projectId = typeof window !== 'undefined' ? getProjectId() : null;
  useEffect(() => {
    if (!projectId) return;
    fetch(`/api/preview-access/${projectId}`)
      .then((r) => r.json<{ protected: boolean }>())
      .then((d) => setAccessProtected(d.protected))
      .catch(() => {/* silently ignore */});
  }, [projectId]);

  const handleToggleAccessCode = async () => {
    if (!projectId) return;
    setCodeLoading(true);
    try {
      if (accessProtected) {
        await fetch(`/api/preview-access/${projectId}`, { method: 'DELETE' });
        setAccessProtected(false);
        setAccessCode(null);
      } else {
        const res = await fetch(`/api/preview-access/${projectId}`, { method: 'POST' });
        const data = await res.json<{ code: string }>();
        setAccessCode(data.code);
        setAccessProtected(true);
      }
    } catch { /* silently ignore */ }
    setCodeLoading(false);
  };

  const handleRegenerateCode = async () => {
    if (!projectId) return;
    setCodeLoading(true);
    try {
      const res = await fetch(`/api/preview-access/${projectId}`, { method: 'POST' });
      const data = await res.json<{ code: string }>();
      setAccessCode(data.code);
    } catch { /* silently ignore */ }
    setCodeLoading(false);
  };

  const handleCopyCode = () => {
    if (!accessCode) return;
    navigator.clipboard.writeText(accessCode).then(() => {
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 2000);
    });
  };

  const appendLog = (line: string) => {
    setBuildLog((prev) => [...prev.slice(-200), line]);
  };

  const handlePublish = async (target: 'web' | 'appstore') => {
    if (target === 'appstore') {
      setMarketplaceOpen(true);
      return;
    }
    if (!projectId) {
      setErrorMsg('Could not determine project ID. Save your project first.');
      setPhase('error');
      return;
    }

    setBuildLog([]);
    setErrorMsg('');
    setBuildNotes([]);
    setNotesOpen(false);
    setPhase('building');

    try {
      // Step 1: flush current files to R2
      appendLog('Saving project files…');
      try {
        const files = collectProjectFiles();
        if (Object.keys(files).length > 0) {
          await fetch(`/api/project/${projectId}/files`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ files }),
          });
        }
      } catch { /* non-fatal */ }

      // Step 2a: sync env vars (e.g. VITE_NOVADB_URL) to the container's .env
      // so Vite can bake the real values into the static bundle at build time.
      appendLog('Syncing environment variables…');
      await fetch(`/api/projects/${projectId}/env-vars`, { method: 'PATCH' }).catch(() => undefined);

      // Step 2b: prepare the build environment. Publishing can run against a cold /
      // slept container that lost its filesystem and node_modules, which previously
      // surfaced as "Build failed" with an empty "{}" log. Re-sync the current source
      // and (re)install deps with cold-start retries so the build always has what it
      // needs — even on a freshly woken container.
      appendLog('Preparing build environment…');
      const currentFiles = (() => {
        try {
          return collectProjectFiles();
        } catch {
          return {} as Record<string, string>;
        }
      })();
      await syncFilesToContainer(projectId, currentFiles, appendLog).catch(() => undefined);

      appendLog('Installing dependencies…');
      await runExec(projectId, 'npm install --prefer-offline --no-audit --no-fund', appendLog, {
        coldStartRetries: 3,
      }).catch(() => undefined);

      // Step 2c: run npm run build in the container
      appendLog('Running npm run build…');
      const { exitCode } = await runExec(projectId, 'npm run build', appendLog, { coldStartRetries: 2 });
      // A POSITIVE exit code is a genuine build failure. exitCode 0 (success) and -1
      // (no [exit] marker, e.g. a Cloudflare timeout on a long build) both proceed to
      // the dist collection step below, which is the real source of truth: it fails
      // loudly if dist/ is genuinely missing.
      if (exitCode > 0) {
        throw new Error('Build failed — check the log above for errors.');
      }
      appendLog('Build step complete — collecting output…');

      // Step 3: collect dist files
      setPhase('uploading');
      appendLog('Collecting built files…');
      const distFiles = await collectDistFiles(projectId, appendLog);
      const count = Object.keys(distFiles).length;
      appendLog(`Uploading ${count} files…`);

      // Step 4: upload to server → R2
      const res = await fetch(`/api/projects/${projectId}/deploy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: distFiles, visibility }),
      });

      if (!res.ok) {
        const msg = await res.text();
        throw new Error(`Deploy failed: ${msg}`);
      }

      const { url, updated_at, created_at, buildNotes: notes } = await res.json<{
        url: string;
        updated_at?: string;
        created_at?: string;
        buildNotes?: string[];
      }>();
      setPublishedUrl(url);
      setPublishedAt(updated_at ?? created_at ?? new Date().toISOString());
      setBuildNotes(Array.isArray(notes) ? notes : []);
      setPhase('done');

      // `npm run build` may have crashed the running dev server.
      // Restart it so the live preview iframe comes back automatically.
      workbenchStore.restartDevServer();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'An unexpected error occurred.');
      setPhase('error');
    }
  };

  const publishing = phase === 'building' || phase === 'uploading';
  const published = phase === 'done';

  return (
    <div
      className="fixed inset-0 z-[200] flex items-start justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="mt-[calc(var(--header-height)+8px)] mr-4 w-80 bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-novaArc-elements-borderColor rounded-t-xl overflow-hidden">
          <span className="font-semibold text-novaArc-elements-textPrimary text-sm">Publish your project</span>
          <button
            onClick={onClose}
            className="i-ph:x text-base text-novaArc-elements-textTertiary hover:text-novaArc-elements-textPrimary transition-colors"
          />
        </div>

        <div className="p-4 space-y-4">
          {publishing ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <div className="i-svg-spinners:90-ring-with-bg text-novaArc-elements-loader-progress text-lg flex-shrink-0" />
                <span className="text-sm text-novaArc-elements-textSecondary">
                  {phase === 'building' ? 'Building…' : 'Uploading…'}
                </span>
              </div>
              {/* Build log */}
              <div className="max-h-48 overflow-y-auto rounded-lg bg-novaArc-elements-background-depth-3 p-2 font-mono text-xs text-novaArc-elements-textSecondary space-y-0.5">
                {buildLog.map((line, i) => (
                  <p key={i} className="leading-5 break-all">{line}</p>
                ))}
              </div>
            </div>
          ) : phase === 'error' ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2 text-red-400">
                <div className="i-ph:warning-circle text-xl" />
                <span className="text-sm font-medium">Deploy failed</span>
              </div>
              <p className="text-xs text-novaArc-elements-textSecondary">{errorMsg}</p>
              {buildLog.length > 0 && (
                <div className="max-h-32 overflow-y-auto rounded-lg bg-novaArc-elements-background-depth-3 p-2 font-mono text-xs text-novaArc-elements-textSecondary space-y-0.5">
                  {buildLog.slice(-20).map((line, i) => (
                    <p key={i} className="leading-5 break-all">{line}</p>
                  ))}
                </div>
              )}
              <button
                onClick={() => setPhase('idle')}
                className="w-full py-2 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary text-sm hover:bg-novaArc-elements-item-backgroundActive transition-colors"
              >
                Try again
              </button>
            </div>
          ) : published ? (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-2 text-green-500">
                <div className="i-ph:check-circle text-xl" />
                <span className="text-sm font-medium">Deployed successfully!</span>
              </div>
              <a
                href={publishedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-novaArc-elements-item-contentAccent hover:underline break-all"
              >
                {publishedUrl}
              </a>
              <p className="text-xs text-novaArc-elements-textSecondary">
                Stable preview link updated {publishedAt ? new Date(publishedAt).toLocaleString() : 'just now'}.
              </p>

              {buildNotes.length > 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 overflow-hidden">
                  <button
                    onClick={() => setNotesOpen((v) => !v)}
                    className="w-full flex items-center justify-between px-3 py-2 text-xs text-amber-300"
                  >
                    <span>Build Notes ({buildNotes.length})</span>
                    <div className={notesOpen ? 'i-ph:caret-up' : 'i-ph:caret-down'} />
                  </button>
                  {notesOpen && (
                    <div className="px-3 pb-3 space-y-1.5">
                      {buildNotes.map((n, i) => (
                        <p key={i} className="text-[11px] text-amber-200 leading-relaxed">{n}</p>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="flex gap-2">
                <button
                  onClick={() => navigator.clipboard.writeText(publishedUrl)}
                  className="flex-1 py-2 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary text-sm hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                >
                  Copy link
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
              <p className="text-xs text-novaArc-elements-textSecondary">
                Runs <code className="font-mono bg-novaArc-elements-background-depth-3 px-1 rounded">npm&nbsp;run&nbsp;build</code> and publishes the output as a static site.
              </p>

              {/* Visibility selector */}
              <div className="relative">
                <button
                  onClick={() => setVisibilityOpen((v) => !v)}
                  className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-sm text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors w-full"
                >
                  <div className={classNames('text-base', visibility === 'public' ? 'i-ph:globe' : 'i-ph:lock-simple')} />
                  <span className="flex-1 text-left capitalize">{visibility}</span>
                  <div className={classNames('text-novaArc-elements-textTertiary text-xs', visibilityOpen ? 'i-ph:caret-up' : 'i-ph:caret-down')} />
                </button>

                {visibilityOpen && (
                  <div className="absolute top-full left-0 mt-1 w-full bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-lg shadow-lg z-10 overflow-hidden">
                    <button
                      onClick={() => { setVisibility('public'); setVisibilityOpen(false); }}
                      className="flex items-start gap-3 w-full px-3 py-2.5 hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                    >
                      <div className="i-ph:globe text-base mt-0.5 flex-shrink-0 text-novaArc-elements-textPrimary" />
                      <div className="text-left">
                        <div className="text-sm font-medium text-novaArc-elements-textPrimary">Public</div>
                        <div className="text-xs text-novaArc-elements-textSecondary">Anyone with the link can view.</div>
                      </div>
                      {visibility === 'public' && <div className="i-ph:check ml-auto text-novaArc-elements-item-contentAccent mt-0.5" />}
                    </button>
                    <button
                      onClick={() => {
                        if (!canPrivate) return;
                        setVisibility('private');
                        setVisibilityOpen(false);
                      }}
                      className={classNames(
                        'flex items-start gap-3 w-full px-3 py-2.5 transition-colors',
                        canPrivate ? 'hover:bg-novaArc-elements-item-backgroundActive' : 'opacity-50 cursor-not-allowed',
                      )}
                    >
                      <div className="i-ph:lock-simple text-base mt-0.5 flex-shrink-0 text-novaArc-elements-textPrimary" />
                      <div className="text-left flex-1">
                        <div className="text-sm font-medium text-novaArc-elements-textPrimary flex items-center gap-1.5">
                          Private
                          {!canPrivate && (
                            <span className="text-xs font-normal px-1.5 py-0.5 rounded bg-novaArc-elements-item-backgroundAccent text-novaArc-elements-item-contentAccent">Teams+</span>
                          )}
                        </div>
                        <div className="text-xs text-novaArc-elements-textSecondary">Only your team can view.</div>
                      </div>
                      {visibility === 'private' && <div className="i-ph:check ml-auto text-novaArc-elements-item-contentAccent mt-0.5" />}
                    </button>
                  </div>
                )}
              </div>

              {/* Publish buttons */}
              <div className="flex items-center gap-2">
                <span className="text-xs text-novaArc-elements-textSecondary flex-shrink-0">Publish on:</span>
                <div className="flex gap-2 flex-1">
                  <button
                    onClick={() => handlePublish('web')}
                    className="flex-1 py-2 rounded-lg bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text text-sm font-medium hover:opacity-90 transition-opacity"
                  >
                    Web
                  </button>
                  <button
                    onClick={() => handlePublish('appstore')}
                    className="flex-1 py-2 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary text-sm font-medium hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                  >
                    App Store
                  </button>
                </div>
              </div>

              {/* ── Access code protection ── */}
              {projectId && (
                <div className="border-t border-novaArc-elements-borderColor pt-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-medium text-novaArc-elements-textPrimary">Preview access code</p>
                      <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">
                        {accessProtected ? 'Visitors must enter the code.' : 'Anyone with the URL can view.'}
                      </p>
                    </div>
                    <button
                      onClick={handleToggleAccessCode}
                      disabled={codeLoading}
                      className={classNames(
                        'relative w-9 h-5 rounded-full transition-colors flex-shrink-0',
                        accessProtected ? 'bg-novaArc-elements-button-primary-background' : 'bg-novaArc-elements-background-depth-3',
                        codeLoading && 'opacity-50 cursor-not-allowed',
                      )}
                    >
                      <span
                        className={classNames(
                          'absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform',
                          accessProtected ? 'translate-x-4' : 'translate-x-0',
                        )}
                      />
                    </button>
                  </div>

                  {accessProtected && (
                    <div className="flex items-center gap-2 bg-novaArc-elements-background-depth-3 rounded-lg px-3 py-2">
                      <div className="i-ph:lock-simple text-sm text-novaArc-elements-textSecondary flex-shrink-0" />
                      <span className="flex-1 font-mono text-sm tracking-widest text-novaArc-elements-textPrimary">
                        {accessCode ?? '••••••'}
                      </span>
                      <button
                        onClick={handleCopyCode}
                        disabled={!accessCode}
                        title="Copy code"
                        className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
                      >
                        <div className={classNames('text-base', codeCopied ? 'i-ph:check text-green-500' : 'i-ph:copy')} />
                      </button>
                      <button
                        onClick={handleRegenerateCode}
                        disabled={codeLoading}
                        title="Regenerate code"
                        className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors disabled:opacity-50"
                      >
                        <div className="i-ph:arrows-clockwise text-base" />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Custom domain section — shown when deployed */}
        {phase === 'done' && publishedUrl && <CustomDomainSection projectId={getProjectId()} />}
      </div>

      <MarketplaceSubmitModal
        open={marketplaceOpen}
        onClose={() => setMarketplaceOpen(false)}
        projectId={projectId}
      />
    </div>
  );
}

// ── Custom Domain Section ─────────────────────────────────────────────────────

interface DomainVerification {
  domain: string;
  status: string;
  txtRecord: string;
  txtValue: string;
  cnameRecord: string;
  cnameTarget: string;
  verifiedAt: string | null;
}

function CustomDomainSection({ projectId }: { projectId: string | null }) {
  const [domain, setDomain] = useState('');
  const [loading, setLoading] = useState(false);
  const [verification, setVerification] = useState<DomainVerification | null>(null);
  const [customDomain, setCustomDomain] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId) return;
    fetch(`/api/projects/${projectId}/domain`)
      .then((r) => r.json<{ customDomain: string | null; verification: DomainVerification | null }>())
      .then((d) => {
        setCustomDomain(d.customDomain);
        if (d.verification) setVerification(d.verification);
      })
      .catch(() => { /* non-fatal */ });
  }, [projectId]);

  const handleAddDomain = async () => {
    if (!projectId || !domain.trim()) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/domain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: domain.trim() }),
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json<DomainVerification>();
      setVerification(data);
      setDomain('');
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed');
    }
    setLoading(false);
  };

  const handleRemoveDomain = async () => {
    if (!projectId) return;
    await fetch(`/api/projects/${projectId}/domain`, { method: 'DELETE' });
    setCustomDomain(null);
    setVerification(null);
  };

  const copy = (text: string, key: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(key);
      setTimeout(() => setCopied(null), 2000);
    });
  };

  if (!projectId) return null;

  return (
    <div className="border-t border-novaArc-elements-borderColor mx-6 mb-6 pt-4">
      <h3 className="text-xs font-semibold text-novaArc-elements-textSecondary uppercase tracking-wider mb-3">
        Custom Domain
      </h3>

      {customDomain ? (
        <div className="flex items-center gap-3 p-3 rounded-lg border border-green-500/30 bg-green-500/5">
          <div className="w-2 h-2 rounded-full bg-green-500 flex-shrink-0" />
          <span className="text-sm text-novaArc-elements-textPrimary font-medium flex-1">{customDomain}</span>
          <a href={`https://${customDomain}`} target="_blank" rel="noopener noreferrer" className="i-ph:arrow-square-out text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary" />
          <button onClick={handleRemoveDomain} className="text-xs text-red-400 hover:text-red-300">Remove</button>
        </div>
      ) : verification ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <div className={classNames('w-2 h-2 rounded-full flex-shrink-0', verification.status === 'verified' ? 'bg-green-500' : 'bg-yellow-500')} />
            <span className="text-sm text-novaArc-elements-textPrimary font-medium">{verification.domain}</span>
            <span className={classNames('text-xs px-1.5 py-0.5 rounded font-medium', verification.status === 'verified' ? 'bg-green-500/15 text-green-400' : 'bg-yellow-500/15 text-yellow-400')}>
              {verification.status}
            </span>
          </div>

          {verification.status === 'pending' && (
            <div className="space-y-2 text-xs">
              <p className="text-novaArc-elements-textSecondary">Add these DNS records to your domain:</p>
              {[
                { label: 'CNAME Record', name: verification.cnameRecord, value: verification.cnameTarget },
                { label: 'TXT Verification', name: verification.txtRecord, value: verification.txtValue },
              ].map(({ label, name, value }) => (
                <div key={label} className="bg-novaArc-elements-background-depth-3 rounded-lg p-2.5 space-y-1">
                  <div className="text-novaArc-elements-textTertiary font-medium">{label}</div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-novaArc-elements-textSecondary flex-shrink-0">Name:</span>
                    <code className="flex-1 font-mono text-novaArc-elements-textPrimary truncate">{name}</code>
                    <button onClick={() => copy(name, label + 'n')} className="i-ph:copy text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary flex-shrink-0" />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-novaArc-elements-textSecondary flex-shrink-0">Value:</span>
                    <code className="flex-1 font-mono text-novaArc-elements-textPrimary truncate text-[10px]">{value}</code>
                    <button onClick={() => copy(value, label + 'v')} className={classNames('flex-shrink-0 text-sm', copied === label + 'v' ? 'i-ph:check text-green-500' : 'i-ph:copy text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary')} />
                  </div>
                </div>
              ))}
              <p className="text-novaArc-elements-textTertiary">Verification is checked automatically every minute.</p>
            </div>
          )}
          <button onClick={handleRemoveDomain} className="text-xs text-red-400 hover:text-red-300">Remove domain</button>
        </div>
      ) : (
        <div className="flex gap-2">
          <input
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="yourdomain.com"
            className="flex-1 px-3 py-1.5 text-sm rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary placeholder-novaArc-elements-textTertiary focus:outline-none focus:border-novaArc-elements-item-contentAccent"
            onKeyDown={(e) => e.key === 'Enter' && handleAddDomain()}
          />
          <button
            onClick={handleAddDomain}
            disabled={loading || !domain.trim()}
            className="px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-sm text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive disabled:opacity-40 transition-colors"
          >
            {loading ? 'Adding…' : 'Add'}
          </button>
        </div>
      )}
    </div>
  );
}

