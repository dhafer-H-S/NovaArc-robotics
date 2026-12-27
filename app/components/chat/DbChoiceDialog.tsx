/**
 * DbChoiceDialog
 *
 * Compact inline card shown in the chat BEFORE the first dev message is sent
 * when both NovaArc Database and Supabase are options.
 * Appears when: the user has Supabase connected at the account level and no
 * per-project DB has been chosen yet.
 */
import { useState } from 'react';

interface Props {
  projectId: string;
  supabaseAccountLabel?: string | null;
  onNovaArc: () => void;          // parent will call auto-db then send pending message
  onSupabase: () => void;         // parent opens SupabaseConnectModal
  onSkip: () => void;             // parent sends pending message without connecting
}

export function DbChoiceDialog({ projectId, supabaseAccountLabel, onNovaArc, onSupabase, onSkip }: Props) {
  const [loading, setLoading] = useState<'novarc' | null>(null);

  const handleNovaArc = async () => {
    setLoading('novarc');
    try {
      onNovaArc();
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="mx-4 mb-4 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 px-4 py-3 border-b border-novaArc-elements-borderColor">
        <div className="i-ph:database-duotone text-lg text-violet-400" />
        <div>
          <p className="text-sm font-semibold text-novaArc-elements-textPrimary">
            Choose a database for this project
          </p>
          <p className="text-xs text-novaArc-elements-textSecondary">
            This project needs persistent storage. Which backend should Nova use?
          </p>
        </div>
      </div>

      {/* Options */}
      <div className="flex flex-col sm:flex-row gap-2 p-3">
        {/* NovaArc Database */}
        <button
          onClick={handleNovaArc}
          disabled={loading === 'novarc'}
          className="flex-1 flex items-center gap-3 px-3 py-3 rounded-xl border border-violet-500/40 bg-violet-500/5 hover:bg-violet-500/10 transition-colors text-left group disabled:opacity-60"
        >
          <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
            style={{ background: 'linear-gradient(135deg,#7c3aed,#4f46e5)' }}>
            {loading === 'novarc' ? (
              <div className="i-ph:spinner-gap animate-spin text-white text-base" />
            ) : (
              <div className="i-ph:database-duotone text-white text-base" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-semibold text-novaArc-elements-textPrimary">NovaArc Database</span>
              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-violet-500/20 text-violet-400 border border-violet-500/30">
                RECOMMENDED
              </span>
            </div>
            <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">
              Instant setup — no configuration needed
            </p>
          </div>
        </button>

        {/* Supabase */}
        <button
          onClick={onSupabase}
          disabled={loading !== null}
          className="flex-1 flex items-center gap-3 px-3 py-3 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 hover:bg-novaArc-elements-background-depth-3 transition-colors text-left disabled:opacity-60"
        >
          <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 bg-[#1a1a2e]">
            <svg width="16" height="16" viewBox="0 0 109 113" fill="none">
              <path d="M63.7076 110.284C60.8481 113.885 55.0502 111.912 54.9813 107.314L53.9738 40.0627L99.1935 40.0627C107.384 40.0627 111.952 49.5228 106.859 55.9374L63.7076 110.284Z" fill="#3ECF8E" />
              <path d="M45.317 2.07103C48.1765 -1.53037 53.9745 0.442937 54.0434 5.04075L54.4849 72.2922H9.83506C1.64436 72.2922 -2.92328 62.8321 2.1698 56.4175L45.317 2.07103Z" fill="#3ECF8E" />
            </svg>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-novaArc-elements-textPrimary">Supabase</p>
            <p className="text-xs text-novaArc-elements-textSecondary mt-0.5 truncate">
              {supabaseAccountLabel ? `Connected as ${supabaseAccountLabel}` : 'Use your connected account'}
            </p>
          </div>
        </button>
      </div>

      {/* Skip */}
      <div className="flex justify-center pb-3">
        <button
          onClick={onSkip}
          disabled={loading !== null}
          className="text-xs text-novaArc-elements-textTertiary hover:text-novaArc-elements-textSecondary transition-colors disabled:opacity-50"
        >
          Skip for now
        </button>
      </div>
    </div>
  );
}
