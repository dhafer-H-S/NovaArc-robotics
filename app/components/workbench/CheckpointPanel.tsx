import { useStore } from '@nanostores/react';
import { formatDistanceToNow } from 'date-fns';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { workbenchStore } from '~/lib/stores/workbench';
import { currentProjectId } from '~/lib/stores/project';
import { WORK_DIR } from '~/utils/constants';

interface Checkpoint {
  id: string;
  label: string;
  message_count: number;
  created_at: string;
}

export function CheckpointPanel() {
  const projectId = useStore(currentProjectId);
  const lastArtifactClosedAt = useStore(workbenchStore.lastArtifactClosedAt);

  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);

  // Re-fetch the checkpoint list whenever a new AI turn completes
  useEffect(() => {
    if (!projectId?.startsWith('p_')) return;

    setLoading(true);

    fetch(`/api/projects/${projectId}/checkpoints`, { cache: 'no-store' })
      .then((r) => r.json<{ checkpoints: Checkpoint[] }>())
      .then((data) => setCheckpoints(data.checkpoints ?? []))
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [projectId, lastArtifactClosedAt]);

  const handleRestore = async (ck: Checkpoint) => {
    if (!projectId || restoring) return;

    setRestoring(ck.id);

    try {
      const res = await fetch(`/api/projects/${projectId}/checkpoints/${ck.id}/restore`, {
        method: 'POST',
      });

      if (!res.ok) throw new Error('Restore failed');

      const { files } = await res.json<{ files: Record<string, string> }>();

      if (!files || Object.keys(files).length === 0) {
        throw new Error('No files in snapshot');
      }

      // Write files into the in-memory workbench store
      for (const [path, content] of Object.entries(files)) {
        workbenchStore.files.setKey(path, { type: 'file', content, isBinary: false });
      }

      // Write files to the container filesystem
      await Promise.allSettled(
        Object.entries(files).map(([absPath, content]) => {
          const rel = absPath
            .replace(new RegExp(`^${WORK_DIR.replace(/\//g, '\\/')}\\/`), '')
            .replace(/^\/+/, '');

          if (!rel) return Promise.resolve();

          return fetch(
            `/api/container/${projectId}/file?path=${encodeURIComponent('/' + rel)}`,
            {
              method: 'PUT',
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
              body: content,
            },
          );
        }),
      );

      // Trigger iframe reload
      workbenchStore.lastArtifactClosedAt.set(Date.now());

      toast.success(`Restored to: ${ck.label}`);
    } catch (err) {
      console.error('[CheckpointPanel] restore error', err);
      toast.error('Restore failed. Please try again.');
    } finally {
      setRestoring(null);
    }
  };

  if (!projectId?.startsWith('p_')) {
    return (
      <div className="flex items-center justify-center h-full text-novaArc-elements-textSecondary text-sm">
        History is only available for saved projects.
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-novaArc-elements-borderColor shrink-0">
        <div className="flex items-center gap-2">
          <div className="i-ph:clock-counter-clockwise text-novaArc-elements-textSecondary text-base" />
          <span className="text-sm font-medium text-novaArc-elements-textPrimary">
            Version History
          </span>
        </div>
        {loading && (
          <div className="i-svg-spinners:90-ring-with-bg text-novaArc-elements-textSecondary text-sm" />
        )}
      </div>

      {/* Checkpoint list */}
      <div className="flex-1 overflow-y-auto py-2">
        {checkpoints.length === 0 && !loading ? (
          <div className="flex flex-col items-center justify-center gap-3 h-full px-6 text-center">
            <div className="i-ph:clock-counter-clockwise text-novaArc-elements-textSecondary text-3xl opacity-40" />
            <p className="text-sm text-novaArc-elements-textSecondary leading-relaxed">
              Checkpoints are saved automatically after each AI response. Start chatting to see your
              version history here.
            </p>
          </div>
        ) : (
          <ul className="space-y-0.5 px-2">
            {checkpoints.map((ck, index) => (
              <CheckpointRow
                key={ck.id}
                checkpoint={ck}
                isLatest={index === 0}
                isRestoring={restoring === ck.id}
                disabled={!!restoring}
                onRestore={() => handleRestore(ck)}
              />
            ))}
          </ul>
        )}
      </div>

      {/* Footer note */}
      <div className="shrink-0 px-4 py-2 border-t border-novaArc-elements-borderColor">
        <p className="text-xs text-novaArc-elements-textSecondary">
          Up to 20 checkpoints are kept per project. Restoring does not delete later checkpoints.
        </p>
      </div>
    </div>
  );
}

interface CheckpointRowProps {
  checkpoint: Checkpoint;
  isLatest: boolean;
  isRestoring: boolean;
  disabled: boolean;
  onRestore: () => void;
}

function CheckpointRow({ checkpoint, isLatest, isRestoring, disabled, onRestore }: CheckpointRowProps) {
  const relativeTime = (() => {
    try {
      return formatDistanceToNow(new Date(checkpoint.created_at), { addSuffix: true });
    } catch {
      return checkpoint.created_at;
    }
  })();

  return (
    <li className="group flex items-start gap-3 px-2 py-2.5 rounded-lg hover:bg-novaArc-elements-item-backgroundActive transition-colors">
      {/* Timeline dot */}
      <div className="flex flex-col items-center mt-1 shrink-0">
        <div
          className={
            isLatest
              ? 'w-2.5 h-2.5 rounded-full bg-novaArc-elements-button-primary-background'
              : 'w-2 h-2 rounded-full bg-novaArc-elements-borderColor mt-0.5'
          }
        />
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        <p className="text-sm text-novaArc-elements-textPrimary truncate leading-tight">
          {checkpoint.label || 'Checkpoint'}
          {isLatest && (
            <span className="ml-2 text-xs text-novaArc-elements-textSecondary font-normal">
              (latest)
            </span>
          )}
        </p>
        <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">
          {relativeTime}
          {checkpoint.message_count > 0 && (
            <span className="ml-2 opacity-70">· {checkpoint.message_count} messages</span>
          )}
        </p>
      </div>

      {/* Restore button */}
      <button
        onClick={onRestore}
        disabled={disabled || isRestoring}
        title={isRestoring ? 'Restoring…' : `Restore to "${checkpoint.label}"`}
        className="shrink-0 flex items-center gap-1 px-2 py-1 rounded text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive border border-transparent hover:border-novaArc-elements-borderColor transition-all opacity-0 group-hover:opacity-100 disabled:opacity-40 disabled:cursor-not-allowed"
      >
        {isRestoring ? (
          <div className="i-svg-spinners:90-ring-with-bg text-sm" />
        ) : (
          <div className="i-ph:arrow-counter-clockwise text-sm" />
        )}
        {isRestoring ? 'Restoring…' : 'Restore'}
      </button>
    </li>
  );
}
