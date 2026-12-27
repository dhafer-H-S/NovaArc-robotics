import { Link } from '@remix-run/react';

interface ShareModalProps {
  onClose: () => void;
  planTier?: 'free' | 'pro' | 'teams' | 'enterprise' | 'demo';
  projectId?: string;
}

const CAN_COLLABORATE: Array<ShareModalProps['planTier']> = ['teams', 'enterprise', 'demo'];

export function ShareModal({ onClose, planTier = 'free', projectId }: ShareModalProps) {
  const canCollaborate = CAN_COLLABORATE.includes(planTier);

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
        <div className="flex items-center justify-between px-4 py-3 border-b border-novaArc-elements-borderColor">
          <span className="font-semibold text-novaArc-elements-textPrimary text-sm">Share your project</span>
          <button
            onClick={onClose}
            className="i-ph:x text-base text-novaArc-elements-textTertiary hover:text-novaArc-elements-textPrimary transition-colors"
          />
        </div>

        <div className="p-4">
          {canCollaborate ? (
            /* ── Enterprise / Teams: redirect to real collaborators page ── */
            <div className="flex flex-col items-center gap-3 bg-novaArc-elements-background-depth-3 rounded-xl p-5 text-center">
              <div className="flex items-center justify-center w-10 h-10 rounded-full bg-accent/10 border border-accent/30">
                <div className="i-ph:users-three-bold text-xl text-accent" />
              </div>
              <div>
                <p className="text-sm font-semibold text-novaArc-elements-textPrimary mb-1">
                  Manage collaborators
                </p>
                <p className="text-xs text-novaArc-elements-textSecondary">
                  Invite teammates, assign roles, and manage access from the project's Collaborators page.
                </p>
              </div>
              {projectId ? (
                <Link
                  to={`/projects/${projectId}/collaborators`}
                  onClick={onClose}
                  className="w-full text-center py-2.5 rounded-lg bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text text-sm font-semibold hover:opacity-90 transition-opacity"
                >
                  Go to Collaborators
                </Link>
              ) : (
                <span className="w-full text-center py-2.5 rounded-lg bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text text-sm font-semibold opacity-50 cursor-not-allowed">
                  Go to Collaborators
                </span>
              )}
              <div className="flex items-center gap-1.5 text-xs text-novaArc-elements-textTertiary">
                <div className="i-ph:crown text-sm text-novaArc-elements-item-contentAccent" />
                {planTier === 'enterprise' ? 'Enterprise — unlimited collaborators' : 'Teams — up to 10 collaborators'}
              </div>
            </div>
          ) : (
            /* ── Free / Pro: upgrade prompt ── */
            <div className="flex flex-col items-center gap-3 bg-novaArc-elements-background-depth-3 rounded-xl p-5">
              <div className="flex items-center justify-center w-10 h-10 rounded-full bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor">
                <div className="i-ph:lock-simple text-xl text-novaArc-elements-textSecondary" />
              </div>
              <div className="text-center">
                <p className="text-sm font-semibold text-novaArc-elements-textPrimary mb-1">
                  Upgrade to invite collaborators
                </p>
                <p className="text-xs text-novaArc-elements-textSecondary">
                  Teams and Enterprise plans let you invite users by email and control their access level.
                </p>
              </div>
              <a
                href="/settings/subscription"
                className="w-full text-center py-2.5 rounded-lg bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text text-sm font-semibold hover:opacity-90 transition-opacity"
                onClick={onClose}
              >
                Upgrade plan
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
