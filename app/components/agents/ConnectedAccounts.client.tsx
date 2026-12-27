import { useCallback, useEffect, useState } from 'react';

interface SessionSummary {
  domain: string;
  label: string;
  source: 'captured' | 'imported';
  expiresAt: number | null;
  updatedAt: string;
  lastUsedAt: string | null;
}

function expiryLabel(expiresAt: number | null): string | null {
  if (!expiresAt) return null;
  const ms = expiresAt * 1000 - Date.now();
  if (ms <= 0) return 'expired';
  const days = Math.round(ms / 86_400_000);
  if (days >= 1) return `expires in ${days}d`;
  const hours = Math.max(1, Math.round(ms / 3_600_000));
  return `expires in ${hours}h`;
}

/**
 * "Connected accounts" — the user's saved website sessions, so a browser agent
 * can act as them without re-entering a password (and for Google/Apple, without
 * doing OAuth in the remote browser at all). Passwords are never stored; only
 * encrypted session cookies, which can be disconnected here at any time.
 */
export function ConnectedAccounts() {
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [showConnect, setShowConnect] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/agents/sessions');
      const data = (await res.json()) as { ok: boolean; sessions?: SessionSummary[] };
      setSessions(data.sessions ?? []);
    } catch {
      setSessions([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const disconnect = async (domain: string) => {
    setBusy(domain);
    try {
      await fetch(`/api/agents/sessions/${encodeURIComponent(domain)}`, { method: 'DELETE' });
      await load();
    } finally {
      setBusy(null);
    }
  };

  const generateToken = async () => {
    setShowConnect(true);
    try {
      const res = await fetch('/api/agents/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intent: 'connect-token' }),
      });
      const data = (await res.json()) as { ok: boolean; token?: string };
      if (data.token) setToken(data.token);
    } catch {
      // ignore
    }
  };

  return (
    <div className="p-3 rounded-lg bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor space-y-2">
      <div className="flex items-center gap-2">
        <div className="i-ph:plugs-connected-bold w-4 h-4 text-accent" />
        <span className="text-sm font-medium text-novaArc-elements-textPrimary">Connected accounts</span>
        <button
          onClick={generateToken}
          className="ml-auto text-xs text-accent hover:underline"
          title="Connect an account from your own browser (works for Google & Apple logins)"
        >
          + Connect
        </button>
      </div>

      {sessions === null ? (
        <p className="text-xs text-novaArc-elements-textTertiary">Loading…</p>
      ) : sessions.length === 0 ? (
        <p className="text-xs text-novaArc-elements-textSecondary">
          No saved sign-ins yet. Sign in once in the live browser, or use <strong>Connect</strong> to import a session
          from your own browser (the only way Google/Apple logins work).
        </p>
      ) : (
        <ul className="space-y-1.5">
          {sessions.map((s) => (
            <li
              key={s.domain}
              className="flex items-center gap-2 text-xs px-2 py-1.5 rounded-md bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor"
            >
              <div className="i-ph:globe-simple-bold w-3.5 h-3.5 text-novaArc-elements-textSecondary flex-shrink-0" />
              <div className="min-w-0">
                <div className="text-novaArc-elements-textPrimary truncate">{s.label}</div>
                <div className="text-[10px] text-novaArc-elements-textTertiary">
                  {s.source === 'imported' ? 'Imported' : 'Saved from sign-in'}
                  {expiryLabel(s.expiresAt) ? ` · ${expiryLabel(s.expiresAt)}` : ''}
                </div>
              </div>
              <button
                onClick={() => disconnect(s.domain)}
                disabled={busy === s.domain}
                className="ml-auto text-novaArc-elements-textTertiary hover:text-novaArc-elements-icon-error disabled:opacity-50"
                title="Disconnect (delete this saved session)"
              >
                {busy === s.domain ? '…' : 'Disconnect'}
              </button>
            </li>
          ))}
        </ul>
      )}

      {showConnect && (
        <div className="mt-2 p-2.5 rounded-md bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor space-y-2">
          <p className="text-xs text-novaArc-elements-textPrimary font-medium">Import a session from your browser</p>
          <ol className="text-[11px] text-novaArc-elements-textSecondary list-decimal ml-4 space-y-1">
            <li>
              Install the NovaArc Connect extension (Chrome/Edge → <em>Load unpacked</em> →{' '}
              <code>browser-extension/</code>).
            </li>
            <li>Open the site in your browser and sign in there (Google/Apple is fine in your own browser).</li>
            <li>Paste this pairing code into the extension, then click “Connect this site”.</li>
          </ol>
          <div className="flex items-center gap-2">
            <input
              readOnly
              value={token ?? 'generating…'}
              className="flex-1 px-2 py-1 rounded bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor text-[11px] font-mono text-novaArc-elements-textPrimary"
            />
            <button
              onClick={() => token && navigator.clipboard?.writeText(token)}
              className="text-[11px] text-accent hover:underline"
            >
              Copy
            </button>
          </div>
          <p className="text-[10px] text-novaArc-elements-textTertiary">
            The code is valid for 30 days and only lets the extension attach sessions to your account. After importing,
            press Refresh.
          </p>
          <button onClick={load} className="text-[11px] text-accent hover:underline">
            Refresh list
          </button>
        </div>
      )}
    </div>
  );
}
