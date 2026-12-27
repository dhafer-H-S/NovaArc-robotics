import { useCallback, useEffect, useState } from 'react';
import { useStore } from '@nanostores/react';
import { useRouteLoaderData } from '@remix-run/react';
import { currentProjectId } from '~/lib/stores/project';
import { workbenchStore } from '~/lib/stores/workbench';
import { SupabaseConnectModal } from './SupabaseConnectModal';

interface DatabasePanelProps {
  onAskNova?: (message: string) => void;
}

interface SupabaseState {
  connected: boolean;
  url?: string;
  tables?: string[];
  connectedAt?: string;
}

interface NovaDbState {
  connected: boolean;
  tursoUrl?: string;
  tables?: string[];
  connectedAt?: string;
}

interface ProjectDbConfigState {
  provider: 'novarc' | 'supabase';
  isConfigured: boolean;
  projectConnected: boolean;
  autoConnectEligible: boolean;
}

const FEATURE_CARDS = [
  {
    icon: 'i-ph:table',
    title: 'Tables',
    description: 'Create tables, manage relationships, and configure your database schema.',
  },
  {
    icon: 'i-ph:lock-simple',
    title: 'Authentication',
    description: 'Configure sign-in methods, OAuth providers, and authentication settings.',
  },
  {
    icon: 'i-ph:brackets-curly',
    title: 'Server functions',
    description: 'Add secure backend functions for tasks such as form handling or fetching API data.',
  },
  {
    icon: 'i-ph:key',
    title: 'Secrets',
    description: 'Store hidden values that your code can use without exposing them publicly.',
  },
  {
    icon: 'i-ph:users',
    title: 'User management',
    description: 'View user sign-ups and understand how people interact with your application.',
    href: '#',
  },
  {
    icon: 'i-ph:folder-open',
    title: 'File storage',
    description: 'Upload, organize, and serve static assets, user uploads, and media files.',
    href: '#',
  },
];

/** Small copy-to-clipboard row for credential display */
function CredentialRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => undefined);
  };

  return (
    <div className="flex items-center gap-2 rounded-lg bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor px-3 py-2">
      <span className="text-xs text-novaArc-elements-textTertiary w-14 flex-shrink-0">{label}</span>
      <span className="flex-1 text-xs font-mono text-novaArc-elements-textPrimary truncate">{value}</span>
      <button
        onClick={handleCopy}
        title="Copy"
        className="flex-shrink-0 text-novaArc-elements-textTertiary hover:text-novaArc-elements-textPrimary transition-colors"
      >
        <div className={copied ? 'i-ph:check text-green-400' : 'i-ph:copy'} />
      </button>
    </div>
  );
}

export function DatabasePanel({ onAskNova }: DatabasePanelProps) {
  const projectId = useStore(currentProjectId);
  const chatRouteData = useRouteLoaderData('routes/chat.$id') as {
    defaultDb?: 'novarc' | 'supabase' | null;
  } | undefined;
  const [showModal, setShowModal] = useState(false);
  const [supabase, setSupabase] = useState<SupabaseState>({ connected: false });
  const [novaDb, setNovaDb] = useState<NovaDbState>({ connected: false });
  const [dbConfig, setDbConfig] = useState<ProjectDbConfigState | null>(null);
  const [dbConfigLoading, setDbConfigLoading] = useState(true);
  const [autoConnectingDefault, setAutoConnectingDefault] = useState(false);
  const testCreds = useStore(workbenchStore.testCredentials);

  const loadDbConfig = useCallback(async (): Promise<ProjectDbConfigState | null> => {
    if (!projectId) {
      return null;
    }

    const res = await fetch(`/api/projects/${projectId}/db-config`).catch(() => null);

    if (!res?.ok) {
      return null;
    }

    return res.json<ProjectDbConfigState>();
  }, [projectId]);

  const loadConnectionState = useCallback(async () => {
    if (!projectId) {
      return;
    }

    const [supabaseState, novaState] = await Promise.all([
      fetch(`/api/projects/${projectId}/supabase`)
        .then((r) => r.json<SupabaseState>())
        .catch((): SupabaseState => ({ connected: false })),
      fetch(`/api/projects/${projectId}/novadb`)
        .then((r) => r.json<NovaDbState>())
        .catch((): NovaDbState => ({ connected: false })),
    ]);

    setSupabase(supabaseState);
    setNovaDb(novaState);

    if (supabaseState.connected) {
      fetch(`/api/projects/${projectId}/env-vars`, { method: 'PATCH' }).catch(() => undefined);
    }

    fetch(`/api/projects/${projectId}/test-credentials`)
      .then((r) => r.json<{ exists: boolean; email?: string; password?: string; name?: string }>())
      .then((d) => {
        if (d.exists && d.email && d.password) {
          workbenchStore.testCredentials.set({ email: d.email, password: d.password, name: d.name ?? 'Test User' });
        }
      })
      .catch(() => undefined);
  }, [projectId]);

  const hydrateDatabaseState = useCallback(async () => {
    if (!projectId) {
      setDbConfig(null);
      setDbConfigLoading(false);
      return;
    }

    setDbConfigLoading(true);

    try {
      let resolved = await loadDbConfig();
      // Chat flow handles first-message auto-connect to keep provisioning
      // deterministic; avoid duplicate background attempts from this panel.
      const skipAutoConnect = true;

      if (!skipAutoConnect && resolved?.autoConnectEligible && !resolved.projectConnected) {
        setAutoConnectingDefault(true);

        if (resolved.provider === 'novarc') {
          await fetch(`/api/projects/${projectId}/auto-db`, { method: 'POST' }).catch(() => null);
        } else {
          await fetch(`/api/projects/${projectId}/supabase`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ intent: 'connectDefault' }),
          }).catch(() => null);
        }

        setAutoConnectingDefault(false);
        resolved = await loadDbConfig();
      }

      setDbConfig(resolved);
      await loadConnectionState();
    } finally {
      setDbConfigLoading(false);
      setAutoConnectingDefault(false);
    }
  }, [loadConnectionState, loadDbConfig, projectId]);

  useEffect(() => {
    void hydrateDatabaseState();
  }, [hydrateDatabaseState]);

  const fallbackDbProvider = chatRouteData?.defaultDb ?? null;
  const isConfigured = dbConfig?.isConfigured ?? Boolean(fallbackDbProvider);
  const resolvedProvider =
    dbConfig?.provider ??
    fallbackDbProvider ??
    (supabase.connected ? 'supabase' : novaDb.connected ? 'novarc' : null);

  const handleDisconnectSupabase = async () => {
    if (!projectId) return;
    await fetch(`/api/projects/${projectId}/supabase`, { method: 'DELETE' });
    await hydrateDatabaseState();
  };

  const handleDisconnectNovaDb = async () => {
    if (!projectId) return;
    await fetch(`/api/projects/${projectId}/novadb`, { method: 'DELETE' });
    await hydrateDatabaseState();
  };

  const handleConnected = (integrationMessage: string) => {
    setShowModal(false);
    void hydrateDatabaseState();
    onAskNova?.(integrationMessage);
  };

  return (
    <div className="h-full overflow-y-auto bg-novaArc-elements-background-depth-1">
      <div className="max-w-2xl mx-auto px-6 py-10 flex flex-col items-center">

        {/* Header */}
        <div className="text-center mb-8">
          <div
            className="w-12 h-12 rounded-xl flex items-center justify-center mx-auto mb-4"
            style={resolvedProvider === 'novarc'
              ? { background: 'linear-gradient(135deg,#7c3aed,#4f46e5)' }
              : { background: '#1a1a2e' }}
          >
            {resolvedProvider === 'novarc' ? (
              <div className="i-ph:database-duotone text-2xl text-white" />
            ) : (
              <svg width="24" height="24" viewBox="0 0 109 113" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M63.7076 110.284C60.8481 113.885 55.0502 111.912 54.9813 107.314L53.9738 40.0627L99.1935 40.0627C107.384 40.0627 111.952 49.5228 106.859 55.9374L63.7076 110.284Z" fill="url(#dp_g1)" />
                <path d="M63.7076 110.284C60.8481 113.885 55.0502 111.912 54.9813 107.314L53.9738 40.0627L99.1935 40.0627C107.384 40.0627 111.952 49.5228 106.859 55.9374L63.7076 110.284Z" fill="url(#dp_g2)" fillOpacity="0.2" />
                <path d="M45.317 2.07103C48.1765 -1.53037 53.9745 0.442937 54.0434 5.04075L54.4849 72.2922H9.83506C1.64436 72.2922 -2.92328 62.8321 2.1698 56.4175L45.317 2.07103Z" fill="#3ECF8E" />
                <defs>
                  <linearGradient id="dp_g1" x1="53.9738" y1="54.974" x2="94.1635" y2="71.8295" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#249361" /><stop offset="1" stopColor="#3ECF8E" />
                  </linearGradient>
                  <linearGradient id="dp_g2" x1="36.1558" y1="30.578" x2="54.4844" y2="65.0806" gradientUnits="userSpaceOnUse">
                    <stop /><stop offset="1" stopOpacity="0" />
                  </linearGradient>
                </defs>
              </svg>
            )}
          </div>
          <h2 className="text-xl font-bold text-novaArc-elements-textPrimary mb-2">
            {dbConfigLoading
              ? 'Resolving Database Settings'
              : autoConnectingDefault
                ? 'Connecting your default database…'
                : resolvedProvider === 'novarc'
              ? 'NovaArc Database Connected'
              : resolvedProvider === 'supabase'
                ? 'Supabase Connected'
                : 'Add a Database to your Project'}
          </h2>
          <p className="text-sm text-novaArc-elements-textSecondary">
            {dbConfigLoading
              ? 'Loading your saved database preference and project settings…'
              : autoConnectingDefault
                ? 'Applying your saved default provider to this project silently. This takes a moment.'
                : resolvedProvider === 'novarc'
              ? 'Your project is using NovaArc Database. Nova will manage schema and auth automatically.'
              : resolvedProvider === 'supabase'
                ? 'Your project is connected to Supabase. NovaArc will use it automatically.'
                : 'Choose Supabase or NovaArc Database — both unlock persistent storage, auth, and backend features.'}
          </p>
        </div>

        {/* Supabase connected card */}
        {supabase.connected && (
          <div className="w-full space-y-3 mb-4">
            <div className="w-full p-4 rounded-xl border border-green-500/30 bg-green-500/5 flex items-start gap-3">
              <div className="w-2 h-2 rounded-full bg-green-500 mt-1.5 flex-shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-novaArc-elements-textPrimary">Supabase connected</div>
                <div className="text-xs text-novaArc-elements-textSecondary truncate mt-0.5">{supabase.url}</div>
                {supabase.tables && supabase.tables.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {supabase.tables.slice(0, 8).map((t) => (
                      <span key={t} className="px-1.5 py-0.5 text-xs rounded bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary font-mono">
                        {t}
                      </span>
                    ))}
                    {supabase.tables.length > 8 && (
                      <span className="px-1.5 py-0.5 text-xs text-novaArc-elements-textTertiary">
                        +{supabase.tables.length - 8} more
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center gap-3 justify-center">
              <button
                onClick={() => setShowModal(true)}
                className="text-sm text-novaArc-elements-item-contentAccent hover:underline font-medium"
              >
                Reconnect / switch
              </button>
              <span className="text-novaArc-elements-textTertiary">·</span>
              <button onClick={handleDisconnectSupabase} className="text-sm text-red-400 hover:text-red-300">
                Disconnect
              </button>
            </div>
          </div>
        )}

        {/* NovaArc Database connected card */}
        {novaDb.connected && (
          <div className="w-full space-y-3 mb-4">
            <div className="w-full p-4 rounded-xl border border-violet-500/30 bg-violet-500/5 flex items-start gap-3">
              <div className="w-2 h-2 rounded-full bg-violet-500 mt-1.5 flex-shrink-0 animate-pulse" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-semibold text-novaArc-elements-textPrimary">NovaArc Database connected</div>
                {novaDb.tables && novaDb.tables.length > 0 ? (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {novaDb.tables.slice(0, 8).map((t) => (
                      <span key={t} className="px-1.5 py-0.5 text-xs rounded bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary font-mono">
                        {t}
                      </span>
                    ))}
                    {novaDb.tables.length > 8 && (
                      <span className="px-1.5 py-0.5 text-xs text-novaArc-elements-textTertiary">
                        +{novaDb.tables.length - 8} more
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-novaArc-elements-textSecondary mt-0.5">
                    No tables yet — Nova will create them on your first build.
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center gap-3 justify-center">
              <button onClick={handleDisconnectNovaDb} className="text-sm text-red-400 hover:text-red-300">
                Disconnect
              </button>
            </div>
          </div>
        )}

        {isConfigured && !supabase.connected && !novaDb.connected && (
          <div className="w-full p-4 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 mb-4 flex items-start gap-3">
            <div className="w-2 h-2 rounded-full bg-green-500 mt-1.5 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-novaArc-elements-textPrimary">
                {resolvedProvider === 'novarc' ? 'NovaArc DB is your active default' : 'Supabase is your active default'}
              </div>
              <div className="text-xs text-novaArc-elements-textSecondary mt-0.5">
                {autoConnectingDefault
                  ? 'Finalizing project-level connection in the background…'
                  : 'This project inherits your saved database preference automatically.'}
              </div>
            </div>
          </div>
        )}

        {/* Not connected — dual CTA */}
        {!isConfigured && !dbConfigLoading && (
          <div className="flex flex-col items-center gap-3 mb-8">
            <button
              onClick={() => setShowModal(true)}
              className="flex items-center gap-2 px-6 py-3 rounded-xl text-white text-sm font-bold hover:opacity-90 active:opacity-80 transition-opacity"
              style={{ background: 'linear-gradient(135deg,#7c3aed,#4f46e5)' }}
            >
              <div className="i-ph:database-duotone text-base" />
              Connect Database
            </button>
            <div className="flex items-center gap-2 text-xs text-novaArc-elements-textTertiary">
              <span className="flex items-center gap-1">
                <svg width="11" height="11" viewBox="0 0 109 113" fill="none"><path d="M63.7076 110.284C60.8481 113.885 55.0502 111.912 54.9813 107.314L53.9738 40.0627L99.1935 40.0627C107.384 40.0627 111.952 49.5228 106.859 55.9374L63.7076 110.284Z" fill="#3ECF8E" /><path d="M45.317 2.07103C48.1765 -1.53037 53.9745 0.442937 54.0434 5.04075L54.4849 72.2922H9.83506C1.64436 72.2922 -2.92328 62.8321 2.1698 56.4175L45.317 2.07103Z" fill="#3ECF8E" /></svg>
                Supabase
              </span>
              <span>or</span>
              <span className="flex items-center gap-1">
                <div className="i-ph:database-duotone text-violet-400 text-xs" />
                NovaArc Database
              </span>
            </div>
          </div>
        )}

        {/* Feature cards grid */}
        <div className="grid grid-cols-3 gap-3 w-full mt-4">
          {FEATURE_CARDS.map((card) => (
            <div
              key={card.title}
              className="flex flex-col gap-2 p-4 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 transition-colors"
            >
              <div className={`${card.icon} text-xl text-novaArc-elements-textPrimary`} />
              <div>
                <div className="text-sm font-semibold text-novaArc-elements-textPrimary mb-1">{card.title}</div>
                <p className="text-xs text-novaArc-elements-textSecondary leading-relaxed">{card.description}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Test Account credentials card — shown after auth is implemented */}
        {testCreds && (
          <div className="w-full p-4 rounded-xl border border-amber-500/30 bg-amber-500/5 mt-6">
            <div className="flex items-center gap-2 mb-3">
              <div className="i-ph:user-circle-duotone text-amber-400 text-lg" />
              <span className="text-sm font-semibold text-novaArc-elements-textPrimary">Test Account</span>
            </div>
            <div className="space-y-2">
              <CredentialRow label="Email" value={testCreds.email} />
              <CredentialRow label="Password" value={testCreds.password} />
            </div>
            <p className="text-xs text-novaArc-elements-textTertiary mt-3">
              Use these credentials to test authentication in your project preview.
            </p>
          </div>
        )}
      </div>

      {/* Database connect modal — 3 tabs: Supabase, NovaArc Database, Manual */}
      {showModal && projectId && (
        <SupabaseConnectModal
          projectId={projectId}
          onClose={() => setShowModal(false)}
          onConnected={handleConnected}
        />
      )}
    </div>
  );
}


