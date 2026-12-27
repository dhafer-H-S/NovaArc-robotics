interface VideoCandidate {
  id: string;
  source: 'user_upload' | 'ai_generated' | 'pexels';
  purpose: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  created_at: string;
}

interface VideoReplaceChoiceDialogProps {
  projectId: string;
  candidates: VideoCandidate[];
  requestPreview?: string | null;
  onSelect: (assetId: string) => void;
  onUseMostRecent: () => void;
  onCancel: () => void;
}

function sourceLabel(source: VideoCandidate['source']): string {
  if (source === 'ai_generated') return 'AI Generated';
  if (source === 'pexels') return 'Pexels Stock';
  return 'Upload';
}

function formatDuration(seconds: number | null): string {
  if (!seconds || seconds <= 0) {
    return '—';
  }

  if (seconds < 60) {
    return `${Math.round(seconds)}s`;
  }

  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60)
    .toString()
    .padStart(2, '0');
  return `${mins}:${secs}`;
}

export function VideoReplaceChoiceDialog({
  projectId,
  candidates,
  requestPreview,
  onSelect,
  onUseMostRecent,
  onCancel,
}: VideoReplaceChoiceDialogProps) {
  const visible = candidates.slice(0, 8);

  return (
    <div className="mx-4 mb-4 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-hidden">
      <div className="px-4 py-3 border-b border-novaArc-elements-borderColor flex items-start gap-2">
        <div className="i-ph:film-strip-duotone text-lg text-violet-400 mt-0.5" />
        <div>
          <p className="text-sm font-semibold text-novaArc-elements-textPrimary">Which video should I replace?</p>
          <p className="text-xs text-novaArc-elements-textSecondary">
            Select one of this project&apos;s videos, or use the most recent one automatically.
          </p>
          {requestPreview ? (
            <p className="text-[11px] text-novaArc-elements-textSecondary mt-1 line-clamp-2">
              Request: “{requestPreview}”
            </p>
          ) : null}
          <p className="text-[11px] text-novaArc-elements-textTertiary mt-1">Project: {projectId}</p>
        </div>
      </div>

      <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
        {visible.map((video) => (
          <button
            key={video.id}
            onClick={() => onSelect(video.id)}
            className="text-left rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 hover:bg-novaArc-elements-background-depth-3 transition-colors overflow-hidden"
          >
            <div className="relative w-full h-24 bg-novaArc-elements-background-depth-3">
              {video.thumbnail_url ? (
                <img src={video.thumbnail_url} alt="video thumbnail" className="w-full h-full object-cover" loading="lazy" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-novaArc-elements-textTertiary">
                  <div className="i-ph:video-camera text-lg" />
                </div>
              )}
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="w-7 h-7 rounded-full bg-black/50 border border-white/40 flex items-center justify-center">
                  <div className="i-ph:play-fill text-white text-sm" />
                </div>
              </div>
            </div>

            <div className="p-2.5 space-y-1">
              <div className="text-xs font-medium text-novaArc-elements-textPrimary truncate">
                {video.purpose ? video.purpose.replace(/_/g, ' ') : 'video'}
              </div>
              <div className="flex items-center justify-between text-[11px] text-novaArc-elements-textSecondary">
                <span>{sourceLabel(video.source)}</span>
                <span>{formatDuration(video.duration_seconds)}</span>
              </div>
            </div>
          </button>
        ))}
      </div>

      <div className="px-3 pb-3 flex items-center justify-between gap-2">
        <button
          onClick={onUseMostRecent}
          className="px-3 py-1.5 rounded-lg text-xs font-medium border border-violet-500/40 text-violet-300 bg-violet-500/10 hover:bg-violet-500/20 transition-colors"
        >
          Use most recent
        </button>
        <button
          onClick={onCancel}
          className="px-3 py-1.5 rounded-lg text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
