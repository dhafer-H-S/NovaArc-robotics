/**
 * CollaboratorList.tsx — Shows project collaborators with avatars, roles, and invite/remove actions.
 *
 * Used by: _app.projects.$id (collaborators panel, can be expanded later)
 * Loads: GET /api/projects/:id/collaborators
 * Actions: invite (POST), remove (DELETE), role change (PATCH)
 */
import { memo, useState } from 'react';
import { Form } from '@remix-run/react';
import { classNames } from '~/utils/classNames';

export interface Collaborator {
  userId: string;
  displayName: string;
  email: string;
  avatarUrl: string | null;
  role: 'owner' | 'co_owner' | 'editor' | 'viewer';
  joinedAt: string;
}

interface CollaboratorListProps {
  collaborators: Collaborator[];
  currentUserId: string;
  isOwner: boolean;
  canManage: boolean;
  /** Route path that handles POST/PATCH/DELETE for collaborators */
  actionPath?: string;
}

const ROLE_OPTIONS = ['co_owner', 'editor', 'viewer'] as const;

const ROLE_LABELS: Record<string, string> = {
  owner:    'Owner',
  co_owner: 'Co-owner',
  editor:   'Editor',
  viewer:   'Viewer',
};

const ROLE_COLORS: Record<string, string> = {
  owner:    'bg-accent/10 text-accent',
  co_owner: 'bg-purple-500/10 text-purple-400',
  editor:   'bg-purple-500/10 text-purple-400',
  viewer:   'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary',
};

function Avatar({ user }: { user: Pick<Collaborator, 'displayName' | 'avatarUrl'> }) {
  return (
    <div className="w-8 h-8 rounded-full overflow-hidden bg-novaArc-elements-background-depth-3 flex-shrink-0 flex items-center justify-center">
      {user.avatarUrl ? (
        <img src={user.avatarUrl} alt={user.displayName} className="w-full h-full object-cover" />
      ) : (
        <span className="text-sm font-semibold text-novaArc-elements-textSecondary">
          {user.displayName.charAt(0).toUpperCase()}
        </span>
      )}
    </div>
  );
}

export const CollaboratorList = memo(function CollaboratorList({
  collaborators,
  currentUserId,
  isOwner,
  canManage,
}: CollaboratorListProps) {
  const [showInviteForm, setShowInviteForm] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  return (
    <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary">
          Collaborators
          <span className="ml-1.5 text-xs font-normal text-novaArc-elements-textSecondary">
            ({collaborators.length})
          </span>
        </h2>
        {canManage && (
          <button
            type="button"
            onClick={() => setShowInviteForm((v) => !v)}
            className="flex items-center gap-1 text-xs text-accent hover:underline"
          >
            <div className="i-ph:plus-bold w-3 h-3" />
            Invite
          </button>
        )}
      </div>

      {/* Invite form */}
      {showInviteForm && (
        <Form method="post" className="flex gap-2 mb-4" onSubmit={() => setShowInviteForm(false)}>
          <input type="hidden" name="intent" value="invite" />
          <input
            name="email"
            type="email"
            required
            placeholder="colleague@email.com"
            className="flex-1 px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60 transition-colors"
          />
          <select
            name="role"
            defaultValue="editor"
            className="px-2 py-1.5 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-sm text-novaArc-elements-textPrimary focus:outline-none"
          >
            {ROLE_OPTIONS.map((r) => (
              <option key={r} value={r}>{ROLE_LABELS[r]}</option>
            ))}
          </select>
          <button
            type="submit"
            className="px-3 py-1.5 rounded-lg bg-accent text-white text-xs font-medium hover:bg-accent/90 transition-colors"
          >
            Send
          </button>
        </Form>
      )}

      {/* Collaborator rows */}
      {collaborators.length === 0 ? (
        <p className="text-xs text-novaArc-elements-textSecondary">No collaborators yet.</p>
      ) : (
        <div className="flex flex-col gap-1">
          {collaborators.map((c) => {
            const isSelf = c.userId === currentUserId;
            const isProjectOwner = c.role === 'owner';

            return (
              <div key={c.userId} className="flex items-center gap-3 py-1.5">
                <Avatar user={c} />

                <div className="flex-1 min-w-0">
                  <p className="text-sm text-novaArc-elements-textPrimary truncate">
                    {c.displayName}
                    {isSelf && (
                      <span className="ml-1.5 text-[10px] text-novaArc-elements-textSecondary">(you)</span>
                    )}
                  </p>
                  <p className="text-xs text-novaArc-elements-textSecondary truncate">{c.email}</p>
                </div>

                {/* Role — dropdown for managers, badge for others */}
                {canManage && !isProjectOwner && !isSelf ? (
                  <Form method="post">
                    <input type="hidden" name="intent" value="change-role" />
                    <input type="hidden" name="userId" value={c.userId} />
                    <select
                      name="role"
                      defaultValue={c.role}
                      onChange={(e) => e.target.form?.requestSubmit()}
                      className="text-xs px-2 py-1 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary focus:outline-none"
                    >
                      {ROLE_OPTIONS.map((r) => (
                        <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                      ))}
                    </select>
                  </Form>
                ) : (
                  <span className={classNames(
                    'text-[10px] font-medium px-1.5 py-0.5 rounded-full flex-shrink-0',
                    ROLE_COLORS[c.role] ?? ROLE_COLORS.viewer,
                  )}>
                    {ROLE_LABELS[c.role]}
                  </span>
                )}

                {/* Remove button */}
                {canManage && !isProjectOwner && !isSelf && (
                  confirmRemove === c.userId ? (
                    <div className="flex gap-1">
                      <Form method="post">
                        <input type="hidden" name="intent" value="remove" />
                        <input type="hidden" name="userId" value={c.userId} />
                        <button type="submit"
                          className="text-[11px] text-red-400 hover:underline px-1">
                          Confirm
                        </button>
                      </Form>
                      <button type="button" onClick={() => setConfirmRemove(null)}
                        className="text-[11px] text-novaArc-elements-textSecondary hover:underline px-1">
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(c.userId)}
                      aria-label={`Remove ${c.displayName}`}
                      className="w-6 h-6 flex items-center justify-center rounded text-novaArc-elements-textSecondary hover:text-red-400 hover:bg-red-500/10 transition-colors flex-shrink-0"
                    >
                      <div className="i-ph:x-bold w-3 h-3" />
                    </button>
                  )
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
