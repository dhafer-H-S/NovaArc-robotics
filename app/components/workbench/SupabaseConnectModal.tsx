/**
 * SupabaseConnectModal
 *
 * Full-screen overlay that prompts the user to connect their Supabase project.
 * Used in two places:
 *  1. Automatically when the AI emits <detect_db_need/> (triggered from Workbench.client.tsx)
 *  2. Manually from DatabasePanel when user clicks "Connect Supabase"
 *
 * Default flow: CREATE a brand new Supabase project for this app.
 * Advanced fallback: link an existing one by URL + Anon Key.
 * (Existing projects are NOT shown in a picker — to avoid polluting users' other projects.)
 */
import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';

interface SupabaseOrg {
  id: string;
  name: string;
}

interface SupabaseState {
  connected: boolean;
  url?: string;
  tables?: string[];
}

type ConnectTab = 'create' | 'novadb' | 'manual';

/** Read a human-friendly error from a failed Response without ever surfacing raw
 *  HTML (Cloudflare/proxy 5xx pages return markup, not JSON). */
async function readErrorMessage(r: Response): Promise<string> {
  const text = await r.text().catch(() => '');
  if (/^\s*</.test(text) || /<html/i.test(text)) {
    return r.status >= 500
      ? 'Supabase is temporarily unreachable. Please try again in a moment.'
      : `Request failed (${r.status}).`;
  }
  try {
    const j = JSON.parse(text) as { error?: { message?: string }; message?: string };
    return j.error?.message ?? j.message ?? text.slice(0, 200);
  } catch {
    return text.slice(0, 200) || `Request failed (${r.status}).`;
  }
}

interface Props {
  projectId: string;
  /** The NovaArc project name (used to auto-fill the new Supabase project name) */
  novaProjectName?: string;
  /** Called when the user dismisses without connecting */
  onClose: () => void;
  /**
   * Called when the connection succeeds.
   * Receives the AI message to send so Nova can integrate Supabase into the project.
   */
  onConnected: (integrationMessage: string) => void;
  /** If true, shows an explanation that the project needs a database */
  showDbNeedExplanation?: boolean;
}

function buildIntegrationMessage(data: SupabaseState): string {
  const tableList = data.tables?.length
    ? `Existing tables found: ${data.tables.join(', ')}.`
    : 'No tables created yet — start fresh.';

  return `Supabase has just been connected to this project. ${tableList}

Please immediately do ALL of the following — do not wait for confirmation:
1. Inspect every source file in this project and understand what it is trying to build.
2. Set up the Supabase client: install @supabase/supabase-js (if not already installed), create a dedicated client file (e.g. src/lib/supabase.ts or src/lib/supabase.js) using createClient() with the correct env vars for this framework:
   - Vite / React: VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
   - Next.js: NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY
3. Replace ALL placeholder UI / "connect your database" fallback screens with real Supabase-powered functionality.
4. Create all database tables and policies required by this app (use SQL via the migration runner or generate the schema).
5. Wire up authentication if the project uses auth (sign up, sign in, sign out, session).
6. Fix EVERY error — the app must be fully functional with no runtime errors, no TypeScript errors, and no broken imports.
7. NEVER leave TODO comments, placeholder code, or half-implemented features.
8. NEVER hardcode credentials — always use import.meta.env.VITE_SUPABASE_URL ?? '' style fallbacks.`;
}

function buildNovaDbIntegrationMessage({ projectId, anonKey }: { projectId: string; anonKey: string }): string {
  const base = `https://novaarc.dev/api/novadb/${projectId}`;
  return `NovaArc Database has just been connected to this project.
VITE_NOVADB_URL = ${base}
VITE_NOVADB_KEY = ${anonKey}

Please immediately do ALL of the following — do not wait for confirmation:
1. Inspect every source file in this project and understand what it is trying to build.
2. Create src/lib/novadb.js with this EXACT implementation:

const BASE = import.meta.env.VITE_NOVADB_URL ?? '';
const KEY = import.meta.env.VITE_NOVADB_KEY ?? '';

async function request(path, body, token) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (token || KEY) },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export const auth = {
  async signUp(email, password, name) {
    const data = await request('/auth/signup', { email, password, name });
    if (data.token) localStorage.setItem('novadb_token', data.token);
    return data;
  },
  async signIn(email, password) {
    const data = await request('/auth/signin', { email, password });
    if (data.token) localStorage.setItem('novadb_token', data.token);
    return data;
  },
  signOut() { localStorage.removeItem('novadb_token'); },
  getToken() { return localStorage.getItem('novadb_token'); },
  async getUser() {
    const token = localStorage.getItem('novadb_token');
    if (!token) return null;
    try { return await request('/auth/me', {}, token); } catch { return null; }
  },
};

export async function query(sql, params = []) {
  const token = localStorage.getItem('novadb_token') || KEY;
  return request('/query', { sql, params }, token);
}

export async function migrate(sql) {
  return request('/migrate', { sql }, KEY);
}

3. Run schema migrations via the migrate() function to create all required tables.
4. Wire up ALL authentication (sign up, sign in, sign out, protected routes).
5. Replace ALL placeholder UI with real database-powered functionality.
6. Fix EVERY error — the app must be fully functional.
7. NEVER hardcode credentials — always use import.meta.env.VITE_NOVADB_URL ?? '' style fallbacks.
8. If env vars are missing, render a friendly placeholder — never crash the app.`;
}

export function SupabaseConnectModal({ projectId, novaProjectName, onClose, onConnected, showDbNeedExplanation }: Props) {
  const [connectTab, setConnectTab] = useState<ConnectTab>('novadb');

  // Supabase limit / NovaArc fallback state
  const [limitHit, setLimitHit] = useState(false);

  // NovaArc DB state
  const [novaCreating, setNovaCreating] = useState(false);
  const [novaError, setNovaError] = useState<string | null>(null);

  // Create-new state
  const [orgs, setOrgs] = useState<SupabaseOrg[] | null>(null);
  const [orgsError, setOrgsError] = useState<string | null>(null);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [newProjectName, setNewProjectName] = useState(novaProjectName ?? '');
  const [creating, setCreating] = useState(false);
  const [creatingStatus, setCreatingStatus] = useState('');
  const [pollingRef, setPollingRef] = useState<string | null>(null);

  // Sync project name if it arrives after initial render
  useEffect(() => {
    if (novaProjectName && !newProjectName) {
      setNewProjectName(novaProjectName);
    }
  }, [novaProjectName]); // eslint-disable-line react-hooks/exhaustive-deps

  // Manual state
  const [sbUrl, setSbUrl] = useState('');
  const [sbKey, setSbKey] = useState('');
  const [sbLoading, setSbLoading] = useState(false);

  // Load Supabase orgs when on "create" tab
  useEffect(() => {
    if (connectTab !== 'create') return;
    setOrgs(null);
    setOrgsError(null);
    fetch('/api/me/supabase-projects?orgs=1')
      .then(async (r) => {
        if (r.status === 401) { setOrgsError('not_connected'); return; }
        if (!r.ok) { setOrgsError(await readErrorMessage(r)); return; }
        const data = await r.json<SupabaseOrg[]>();
        setOrgs(data);
        if (data.length > 0) setSelectedOrgId(data[0].id);
      })
      .catch((e: unknown) => setOrgsError(e instanceof Error ? e.message : 'Could not reach Supabase. Please try again.'));
  }, [connectTab]);

  // Poll the created project for readiness
  useEffect(() => {
    if (!pollingRef) return;
    let stopped = false;
    let attempts = 0;

    const poll = async () => {
      while (!stopped && attempts < 60) {
        await new Promise((r) => setTimeout(r, 5000));
        attempts++;
        try {
          const res = await fetch(`/api/me/supabase-projects?status=${pollingRef}`);
          const data = await res.json<{ ready: boolean; anonKey?: string; url?: string; status?: string }>();
          if (data.ready && data.anonKey && data.url) {
            stopped = true;
            setPollingRef(null);
            // Now connect it to this NovaArc project
            const connectRes = await fetch(`/api/projects/${projectId}/supabase`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ url: data.url, anonKey: data.anonKey }),
            });
            if (!connectRes.ok) throw new Error(await connectRes.text());
            const connected = await connectRes.json<SupabaseState>();
            setCreating(false);
            toast.success('Supabase project ready and connected!');
            onConnected(buildIntegrationMessage(connected));
            return;
          }
          setCreatingStatus(`Provisioning… (${data.status ?? 'COMING_UP'}) — this takes 1-2 minutes`);
        } catch {
          // keep polling
        }
      }
      if (!stopped) {
        setCreating(false);
        setPollingRef(null);
        toast.error('Timed out waiting for Supabase project. Check supabase.com and try manual connection.');
      }
    };

    poll();
    return () => { stopped = true; };
  }, [pollingRef, projectId, onConnected]);

  const handleCreate = async () => {
    if (!newProjectName.trim()) { toast.error('Enter a project name'); return; }
    setCreating(true);
    setCreatingStatus('Creating Supabase project…');
    try {
      const res = await fetch('/api/me/supabase-projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newProjectName.trim(),
          organizationId: selectedOrgId || undefined,
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        // Detect Supabase free tier project limit
        if (/maximum limits|2 project|free limit|exceeded/i.test(errText)) {
          setLimitHit(true);
        }
        throw new Error(errText);
      }
      const created = await res.json<{ ref: string; name: string; status: string }>();
      setCreatingStatus(`Project "${created.name}" created. Waiting for it to be ready…`);
      setPollingRef(created.ref);
    } catch (e: unknown) {
      setCreating(false);
      setCreatingStatus('');
      toast.error(e instanceof Error ? e.message : 'Failed to create project');
    }
  };

  const handleCreateNovaDb = async () => {
    setNovaCreating(true);
    setNovaError(null);
    try {
      const res = await fetch('/api/me/novadb-projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId }),
      });
      if (!res.ok) throw new Error(await res.text());
      const { anonKey } = await res.json<{ anonKey: string; tursoUrl: string }>();
      // Sync env vars to this project's container
      const connectRes = await fetch(`/api/projects/${projectId}/novadb`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!connectRes.ok) throw new Error(await connectRes.text());
      toast.success('NovaArc Database created and connected!');
      onConnected(buildNovaDbIntegrationMessage({ projectId, anonKey }));
    } catch (e: unknown) {
      setNovaError(e instanceof Error ? e.message : 'Failed to create database');
      setNovaCreating(false);
    }
  };

  const handleManualConnect = async () => {
    if (!sbUrl.trim() || !sbKey.trim()) { toast.error('Fill in all fields'); return; }
    setSbLoading(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/supabase`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: sbUrl.trim(), anonKey: sbKey.trim() }),
      });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json<SupabaseState>();
      toast.success(data.tables?.length ? `Connected — ${data.tables.length} tables found` : 'Connected to Supabase');
      onConnected(buildIntegrationMessage(data));
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Connection failed');
    }
    setSbLoading(false);
  };

  return (
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget && !creating) onClose(); }}
    >
      <div
        className="w-full max-w-md mx-4 bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 pt-6 pb-4 border-b border-novaArc-elements-borderColor flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-[#1a1a2e] flex items-center justify-center flex-shrink-0 mt-0.5">
            <svg width="18" height="18" viewBox="0 0 109 113" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M63.7076 110.284C60.8481 113.885 55.0502 111.912 54.9813 107.314L53.9738 40.0627L99.1935 40.0627C107.384 40.0627 111.952 49.5228 106.859 55.9374L63.7076 110.284Z" fill="url(#sb_grad1)" />
              <path d="M63.7076 110.284C60.8481 113.885 55.0502 111.912 54.9813 107.314L53.9738 40.0627L99.1935 40.0627C107.384 40.0627 111.952 49.5228 106.859 55.9374L63.7076 110.284Z" fill="url(#sb_grad2)" fillOpacity="0.2" />
              <path d="M45.317 2.07103C48.1765 -1.53037 53.9745 0.442937 54.0434 5.04075L54.4849 72.2922H9.83506C1.64436 72.2922 -2.92328 62.8321 2.1698 56.4175L45.317 2.07103Z" fill="#3ECF8E" />
              <defs>
                <linearGradient id="sb_grad1" x1="53.9738" y1="54.974" x2="94.1635" y2="71.8295" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#249361" /><stop offset="1" stopColor="#3ECF8E" />
                </linearGradient>
                <linearGradient id="sb_grad2" x1="36.1558" y1="30.578" x2="54.4844" y2="65.0806" gradientUnits="userSpaceOnUse">
                  <stop /><stop offset="1" stopOpacity="0" />
                </linearGradient>
              </defs>
            </svg>
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-sm font-bold text-novaArc-elements-textPrimary">
              {showDbNeedExplanation ? 'This project needs a database' : 'Connect Supabase'}
            </h2>
            <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">
              {showDbNeedExplanation
                ? 'NovaArc will create a dedicated Supabase project and wire up your database automatically.'
                : 'A fresh Supabase project will be created for this app.'}
            </p>
          </div>
          {!creating && (
            <button
              onClick={onClose}
              className="i-ph:x text-novaArc-elements-textTertiary hover:text-novaArc-elements-textPrimary text-lg transition-colors flex-shrink-0"
            />
          )}
        </div>

        {/* Tabs */}
        <div className="flex border-b border-novaArc-elements-borderColor">
          {([
            { id: 'create' as ConnectTab, label: '✨ Supabase' },
            { id: 'novadb' as ConnectTab, label: '🚀 NovaArc Database' },
            { id: 'manual' as ConnectTab, label: '🔗 Manual (URL + Key)' },
          ]).map((tab) => (
            <button
              key={tab.id}
              onClick={() => { if (!creating) setConnectTab(tab.id); }}
              disabled={creating}
              className={[
                'flex-1 py-2.5 text-xs font-semibold transition-colors',
                connectTab === tab.id
                  ? 'text-novaArc-elements-textPrimary border-b-2 border-[#3ECF8E]'
                  : 'text-novaArc-elements-textTertiary hover:text-novaArc-elements-textSecondary',
                creating ? 'opacity-50 cursor-not-allowed' : '',
              ].join(' ')}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="p-6">
          {connectTab === 'novadb' ? (
            /* NovaArc Database tab */
            <div className="space-y-4">
              <div className="flex flex-col items-center text-center py-4 gap-3">
                <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 flex items-center justify-center">
                  <div className="i-ph:database-duotone text-2xl text-white" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-novaArc-elements-textPrimary">NovaArc Database</h3>
                  <p className="text-xs text-novaArc-elements-textSecondary mt-1">
                    A dedicated database — no Supabase account needed, no project limits.
                  </p>
                </div>
                {novaError && (
                  <p className="text-xs text-red-400 text-center">{novaError}</p>
                )}
              </div>
              <button
                onClick={handleCreateNovaDb}
                disabled={novaCreating}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-gradient-to-r from-violet-600 to-indigo-600 text-white text-sm font-bold hover:opacity-90 disabled:opacity-50 transition-opacity"
              >
                {novaCreating
                  ? <><div className="i-svg-spinners:90-ring-with-bg text-base" />Creating database…</>
                  : <><div className="i-ph:rocket-launch text-base" />Create NovaArc Database</>}
              </button>
              <p className="text-xs text-novaArc-elements-textTertiary text-center">
                One dedicated database per project — isolated, instant, and free.
              </p>
            </div>
          ) : connectTab === 'create' ? (
            <div className="space-y-4">
              {creating ? (
                /* Provisioning progress */
                <div className="py-6 flex flex-col items-center gap-4 text-center">
                  <div className="i-svg-spinners:90-ring-with-bg text-3xl text-[#3ECF8E]" />
                  <div>
                    <p className="text-sm font-semibold text-novaArc-elements-textPrimary">Creating your Supabase project…</p>
                    <p className="text-xs text-novaArc-elements-textSecondary mt-1">{creatingStatus}</p>
                  </div>
                  <p className="text-xs text-novaArc-elements-textTertiary">
                    This usually takes 1–2 minutes. Don't close this window.
                  </p>
                </div>
              ) : orgsError === 'not_connected' ? (
                /* Supabase OAuth not linked */
                <div className="text-center py-4 space-y-3">
                  <p className="text-sm text-novaArc-elements-textSecondary">
                    Connect your Supabase account first so NovaArc can create projects on your behalf.
                  </p>
                  <a
                    href="/settings/applications"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#3ECF8E] text-[#1a1a2e] text-sm font-bold hover:opacity-90 transition-opacity"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Connect Supabase Account →
                  </a>
                  <p className="text-xs text-novaArc-elements-textTertiary">
                    Or use the <button onClick={() => setConnectTab('manual')} className="underline hover:text-novaArc-elements-textSecondary">manual tab</button> to paste URL + Key.
                  </p>
                </div>
              ) : orgsError ? (
                <div className="text-center py-4 space-y-3">
                  <p className="text-sm text-red-400">{orgsError}</p>
                  <button
                    onClick={() => setConnectTab('novadb')}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gradient-to-r from-violet-600 to-indigo-600 text-white text-sm font-bold hover:opacity-90 transition-opacity"
                  >
                    <div className="i-ph:rocket-launch text-base" />
                    Use NovaArc Database instead
                  </button>
                </div>
              ) : orgs === null ? (
                <div className="flex items-center gap-2 text-sm text-novaArc-elements-textSecondary py-4 justify-center">
                  <div className="i-svg-spinners:90-ring-with-bg text-base" />
                  Loading your Supabase account…
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                      Project name
                    </label>
                    <input
                      value={newProjectName}
                      onChange={(e) => setNewProjectName(e.target.value)}
                      placeholder="my-linktree-app"
                      className="w-full px-3 py-2 text-sm rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary placeholder-novaArc-elements-textTertiary focus:outline-none focus:border-[#3ECF8E]"
                    />
                    <p className="text-xs text-novaArc-elements-textTertiary mt-1">
                      A brand new Supabase project will be created — your existing projects won't be touched.
                    </p>
                  </div>

                  {orgs.length > 1 && (
                    <div>
                      <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                        Organization
                      </label>
                      <select
                        value={selectedOrgId}
                        onChange={(e) => setSelectedOrgId(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary focus:outline-none focus:border-[#3ECF8E]"
                      >
                        {orgs.map((o) => (
                          <option key={o.id} value={o.id}>{o.name}</option>
                        ))}
                      </select>
                    </div>
                  )}

                  {limitHit && (
                    <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-orange-500/10 border border-orange-500/30 text-xs text-orange-400">
                      <div className="i-ph:warning-circle flex-shrink-0 text-base" />
                      <span>Supabase free tier is full (2-project limit).</span>
                      <button
                        onClick={() => { setLimitHit(false); setConnectTab('novadb'); }}
                        className="ml-auto font-semibold underline whitespace-nowrap hover:text-orange-300"
                      >
                        Switch to NovaArc Database →
                      </button>
                    </div>
                  )}

                  <button
                    onClick={handleCreate}
                    disabled={!newProjectName.trim()}
                    className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#3ECF8E] text-[#1a1a2e] text-sm font-bold hover:opacity-90 disabled:opacity-50 transition-opacity"
                  >
                    <div className="i-ph:sparkle text-base" />
                    Create Supabase project
                  </button>
                </>
              )}
            </div>
          ) : (
            /* Manual / link existing tab */
            <div className="space-y-4">
              <p className="text-xs text-novaArc-elements-textSecondary">
                Paste credentials from an existing Supabase project. This links it directly — make sure it's dedicated to this app.
              </p>
              <div>
                <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                  Project URL
                  <a href="https://supabase.com/dashboard/project/_/settings/api" target="_blank" rel="noopener noreferrer" className="ml-1.5 text-[#3ECF8E] hover:underline">(find it here)</a>
                </label>
                <input
                  value={sbUrl}
                  onChange={(e) => setSbUrl(e.target.value)}
                  placeholder="https://xyzabc.supabase.co"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary placeholder-novaArc-elements-textTertiary focus:outline-none focus:border-[#3ECF8E]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                  Anon (public) Key
                </label>
                <input
                  value={sbKey}
                  onChange={(e) => setSbKey(e.target.value)}
                  type="password"
                  placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-novaArc-elements-textPrimary placeholder-novaArc-elements-textTertiary focus:outline-none focus:border-[#3ECF8E]"
                />
                <p className="text-xs text-novaArc-elements-textTertiary mt-1">The public anon key — safe to use in the browser.</p>
              </div>
              <button
                onClick={handleManualConnect}
                disabled={sbLoading}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-[#3ECF8E] text-[#1a1a2e] text-sm font-bold hover:opacity-90 disabled:opacity-50 transition-opacity"
              >
                {sbLoading ? <><div className="i-svg-spinners:90-ring-with-bg text-base" />Connecting…</> : 'Connect Supabase'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
