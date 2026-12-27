import { useEffect, useState } from 'react';
import { useStore } from '@nanostores/react';
import { currentProjectId } from '~/lib/stores/project';
import { classNames } from '~/utils/classNames';

interface Analytics {
  checkpoints: number;
  lastCheckpointAt: string | null;
  lastCheckpointLabel: string | null;
  deploys: number;
  lastDeployAt: string | null;
  lastDeployUrl: string | null;
  recentDeploys: { id: string; site_url: string; created_at: string }[];
  envVarCount: number;
  filesCount: number;
  supabaseConnected: boolean;
}

function timeAgo(dateStr: string): string {
  const date = new Date(dateStr);
  const secs = Math.floor((Date.now() - date.getTime()) / 1000);
  if (secs < 60) return 'just now';
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  return `${Math.floor(secs / 86400)}d ago`;
}

export function AnalyticsPanel() {
  const projectId = useStore(currentProjectId);
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!projectId) { setLoading(false); return; }
    setLoading(true);
    fetch(`/api/projects/${projectId}/analytics`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json<Analytics>();
      })
      .then((d) => { setData(d); setLoading(false); })
      .catch((e) => { setError(e.message); setLoading(false); });
  }, [projectId]);

  if (!projectId) {
    return (
      <div className="h-full flex items-center justify-center text-novaArc-elements-textTertiary text-sm">
        No project open
      </div>
    );
  }

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="i-svg-spinners:90-ring-with-bg text-2xl text-novaArc-elements-textTertiary" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex items-center justify-center text-red-400 text-sm">{error}</div>
    );
  }

  if (!data) return null;

  const safeRecentDeploys = Array.isArray(data.recentDeploys) ? data.recentDeploys : [];

  const stats = [
    {
      icon: 'i-ph:files',
      label: 'Files',
      value: Number.isFinite(Number(data.filesCount)) ? Number(data.filesCount) : 0,
      sub: null,
    },
    {
      icon: 'i-ph:clock-counter-clockwise',
      label: 'Checkpoints',
      value: Number.isFinite(Number(data.checkpoints)) ? Number(data.checkpoints) : 0,
      sub: data.lastCheckpointAt ? timeAgo(data.lastCheckpointAt) : null,
    },
    {
      icon: 'i-ph:rocket-launch',
      label: 'Deploys',
      value: Number.isFinite(Number(data.deploys)) ? Number(data.deploys) : 0,
      sub: data.lastDeployAt ? timeAgo(data.lastDeployAt) : null,
    },
    {
      icon: 'i-ph:key',
      label: 'Env Vars',
      value: Number.isFinite(Number(data.envVarCount)) ? Number(data.envVarCount) : 0,
      sub: null,
    },
  ];

  return (
    <div className="h-full overflow-y-auto bg-novaArc-elements-background-depth-1">
      <div className="p-6 space-y-6">

        {/* Header */}
        <div>
          <h2 className="text-base font-bold text-novaArc-elements-textPrimary">Project Analytics</h2>
          <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">
            Overview of your project&apos;s activity and resources.
          </p>
        </div>

        {/* Stat cards */}
        <div className="grid grid-cols-2 gap-3">
          {stats.map((s) => (
            <div
              key={s.label}
              className="p-4 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 flex flex-col gap-1"
            >
              <div className="flex items-center gap-2">
                <div className={classNames(s.icon, 'text-base text-novaArc-elements-textSecondary')} />
                <span className="text-xs text-novaArc-elements-textSecondary">{s.label}</span>
              </div>
              <div className="text-2xl font-bold text-novaArc-elements-textPrimary tabular-nums">
                {(Number.isFinite(Number(s.value)) ? Number(s.value) : 0).toLocaleString()}
              </div>
              {s.sub && (
                <div className="text-xs text-novaArc-elements-textTertiary">Last: {s.sub}</div>
              )}
            </div>
          ))}
        </div>

        {/* Supabase indicator */}
        <div className={classNames(
          'flex items-center gap-3 px-4 py-3 rounded-xl border',
          data.supabaseConnected
            ? 'border-green-500/30 bg-green-500/5'
            : 'border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2',
        )}>
          <div className={classNames(
            'w-2 h-2 rounded-full flex-shrink-0',
            data.supabaseConnected ? 'bg-green-500' : 'bg-novaArc-elements-textTertiary',
          )} />
          <span className="text-sm text-novaArc-elements-textPrimary font-medium">
            {data.supabaseConnected ? 'Supabase connected' : 'Supabase not connected'}
          </span>
          {!data.supabaseConnected && (
            <button
              onClick={() => { window.dispatchEvent(new CustomEvent('nova:open-database-panel')); }}
              className="ml-auto text-xs text-novaArc-elements-item-contentAccent hover:underline"
            >
              Connect →
            </button>
          )}
        </div>

        {/* Recent deploys */}
        {safeRecentDeploys.length > 0 && (
          <div>
            <h3 className="text-xs font-semibold text-novaArc-elements-textSecondary uppercase tracking-wider mb-3">
              Recent Deploys
            </h3>
            <div className="space-y-2">
              {safeRecentDeploys.map((d, i) => (
                <div
                  key={d.id}
                  className="flex items-center gap-3 px-3 py-2.5 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2"
                >
                  <div className={classNames(
                    'w-1.5 h-1.5 rounded-full flex-shrink-0',
                    i === 0 ? 'bg-green-500' : 'bg-novaArc-elements-textTertiary',
                  )} />
                  <a
                    href={d.site_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-novaArc-elements-item-contentAccent hover:underline flex-1 truncate"
                  >
                    {d.site_url}
                  </a>
                  <span className="text-xs text-novaArc-elements-textTertiary flex-shrink-0">
                    {timeAgo(d.created_at)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Empty state for deploys */}
        {safeRecentDeploys.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <div className="i-ph:rocket-launch text-3xl text-novaArc-elements-textTertiary" />
            <p className="text-sm text-novaArc-elements-textSecondary">No deploys yet</p>
            <p className="text-xs text-novaArc-elements-textTertiary">
              Click &quot;Publish&quot; to deploy your project to the web.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
