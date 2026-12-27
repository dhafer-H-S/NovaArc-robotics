/**
 * ProjectContextMenu.tsx — Dropdown context menu for project cards.
 *
 * Renders a ⋮ trigger button. When open, shows actions based on the user's role.
 * Actions are submitted as Remix form POSTs to the parent route's action.
 *
 * Usage:
 *   <ProjectContextMenu projectId={p.id} role={p.role} isStarred={p.isStarred} />
 */
import { memo, useEffect, useRef, useState } from 'react';
import { Form, Link } from '@remix-run/react';
import { classNames } from '~/utils/classNames';

interface ProjectContextMenuProps {
  projectId: string;
  role: string;
  isStarred: boolean;
  onDismiss?: () => void;
}

interface MenuItem {
  id: string;
  label: string;
  icon: string;
  intent?: string;
  href?: string;
  destructive?: boolean;
  /** Minimum role needed */
  minRole?: string;
}

const ROLE_RANK: Record<string, number> = {
  viewer: 0, editor: 1, co_owner: 2, owner: 3,
};

function hasRole(userRole: string, required: string): boolean {
  return (ROLE_RANK[userRole] ?? 0) >= (ROLE_RANK[required] ?? 0);
}

const MENU_ITEMS: MenuItem[] = [
  { id: 'open',      label: 'Open',              icon: 'i-ph:arrow-square-out-bold', href: 'open' },
  { id: 'details',   label: 'View details',       icon: 'i-ph:info-bold',            href: 'details' },
  { id: 'star',      label: 'Star',               icon: 'i-ph:star-bold',            intent: 'star',      minRole: 'viewer' },
  { id: 'unstar',    label: 'Unstar',             icon: 'i-ph:star-fill',            intent: 'unstar',    minRole: 'viewer' },
  { id: 'duplicate', label: 'Duplicate',          icon: 'i-ph:copy-bold',            intent: 'duplicate', minRole: 'editor' },
  { id: 'archive',   label: 'Archive',            icon: 'i-ph:archive-bold',         intent: 'archive',   minRole: 'co_owner' },
  { id: 'delete',    label: 'Delete',             icon: 'i-ph:trash-bold',           intent: 'delete',    minRole: 'owner', destructive: true },
];

export const ProjectContextMenu = memo(function ProjectContextMenu({
  projectId,
  role,
  isStarred,
  onDismiss,
}: ProjectContextMenuProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handler(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
        onDismiss?.();
      }
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open, onDismiss]);

  const visibleItems = MENU_ITEMS.filter((item) => {
    if (item.id === 'star' && isStarred) return false;
    if (item.id === 'unstar' && !isStarred) return false;
    if (item.minRole && !hasRole(role, item.minRole)) return false;
    return true;
  });

  return (
    <div ref={menuRef} className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Project options"
        aria-haspopup="menu"
        aria-expanded={open}
        className="w-7 h-7 flex items-center justify-center rounded-md text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
      >
        <div className="i-ph:dots-three-bold w-4 h-4" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1 w-44 z-50 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 shadow-lg overflow-hidden py-1"
        >
          {visibleItems.map((item, idx) => {
            const isDivider =
              (item.id === 'archive' && visibleItems[idx - 1]?.id !== 'archive') ||
              (item.id === 'delete');

            return (
              <div key={item.id}>
                {isDivider && (
                  <div className="my-1 border-t border-novaArc-elements-borderColor" />
                )}

                {item.href ? (
                  /* Navigation item */
                  <Link
                    to={item.href === 'open' ? `/chat/${projectId}` : `/projects/${projectId}`}
                    role="menuitem"
                    className="flex items-center gap-2.5 px-3 py-2 text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                    onClick={() => setOpen(false)}
                  >
                    <div className={classNames(item.icon, 'w-4 h-4 flex-shrink-0')} />
                    {item.label}
                  </Link>
                ) : (
                  /* Form-based action */
                  <Form method="post" onSubmit={() => setOpen(false)}>
                    <input type="hidden" name="projectId" value={projectId} />
                    <input type="hidden" name="intent" value={item.intent!} />
                    <button
                      type="submit"
                      role="menuitem"
                      className={classNames(
                        'w-full flex items-center gap-2.5 px-3 py-2 text-sm transition-colors',
                        item.destructive
                          ? 'text-red-400 hover:bg-red-500/10'
                          : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
                      )}
                    >
                      <div className={classNames(item.icon, 'w-4 h-4 flex-shrink-0')} />
                      {item.label}
                    </button>
                  </Form>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
