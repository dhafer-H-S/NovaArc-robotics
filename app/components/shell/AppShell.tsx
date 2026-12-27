import { Form, Link, NavLink, useNavigation } from '@remix-run/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';
import { classNames } from '~/utils/classNames';
import { useAuth, useIsAdmin, usePlanTier } from '~/lib/hooks/useAuth';
import { ThemeSwitch } from '~/components/ui/ThemeSwitch';
import { ClientOnly } from 'remix-utils/client-only';
import { LanguagePicker } from '~/components/shell/LanguagePicker';
import { KidsDecorations } from '~/components/shell/KidsDecorations';
import { TeenDecorations } from '~/components/shell/TeenDecorations';
import { useT } from '~/lib/i18n';
import { kidsModeStore, teenModeStore } from '~/lib/stores/theme';
import { sidebarCollapsedStore, toggleSidebar } from '~/lib/stores/sidebar';
import type { SessionUser } from 'load-context';

// ── Types ─────────────────────────────────────────────────────────────────────

interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: string;
  /** Optional emoji rendered instead of the icon (used by pinned agents). */
  emoji?: string;
  external?: boolean;
}

interface Workspace {
  id: string;
  name: string;
  planTier: string;
  isActive?: boolean;
}

interface AppShellProps {
  /** Passed directly from the _app layout loader — always populated when authenticated */
  user?: SessionUser | null;
  /** Loaded from the _app layout route — null during loading */
  activeWorkspace?: Workspace | null;
  availableWorkspaces?: Workspace[];
  pendingNotifCount?: number;
  /** Agents the user pinned to the sidebar. */
  pinnedAgents?: { id: string; name: string; avatar: string; requiresBrowser: boolean }[];
  children: React.ReactNode;
}

interface Notification {
  id: string;
  type: string;
  title: string;
  body: string;
  data: { project_id?: string; invite_id?: string; role?: string } | null;
  read: boolean;
  createdAt: string;
}

// ── Static nav items (ordered per spec 23) ───────────────────────────────────
// Labels are translated at render-time via useT(); keep IDs stable.
const NAV_ITEMS: NavItem[] = [
  { id: 'home',     label: 'home',     href: '/',                 icon: 'i-ph:house-bold' },
  { id: 'projects', label: 'projects', href: '/projects',         icon: 'i-ph:folder-bold' },
  { id: 'marketing', label: 'marketingOrg', href: '/marketing',  icon: 'i-ph:megaphone-bold' },
  { id: 'robotics', label: 'robotics', href: '/robotics',  icon: 'i-ph:cpu-bold' },
  { id: 'agents',   label: 'agents',   href: '/agents',           icon: 'i-ph:robot-bold' },
  { id: 'starred',  label: 'starred',  href: '/projects/starred', icon: 'i-ph:star-bold' },
  { id: 'recent',   label: 'recentlyViewed', href: '/projects/recent', icon: 'i-ph:clock-bold' },
  { id: 'shared',   label: 'sharedWithYou', href: '/projects/shared', icon: 'i-ph:users-bold' },
  { id: 'help',     label: 'help',     href: '/help',             icon: 'i-ph:question-bold' },
];

const SOCIAL_LINKS = [
  { id: 'instagram', href: 'https://instagram.com/novaarc', icon: 'i-ph:instagram-logo-bold', label: 'Instagram' },
  { id: 'linkedin',  href: 'https://linkedin.com/company/novaarc', icon: 'i-ph:linkedin-logo-bold', label: 'LinkedIn' },
];

const PLAN_COLORS: Record<string, string> = {
  free:       'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary',
  pro:        'bg-accent/15 text-accent',
  teams:      'bg-purple-500/15 text-purple-400',
  enterprise: 'bg-yellow-500/15 text-yellow-400',
  demo:       'bg-green-500/15 text-green-400',
};

// ── Sub-components ────────────────────────────────────────────────────────────

function PlanBadge({ tier }: { tier: string }) {
  const color = PLAN_COLORS[tier] ?? PLAN_COLORS.free;
  return (
    <span className={classNames('text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-full', color)}>
      {tier}
    </span>
  );
}

function WorkspaceSwitcher({
  activeWorkspace,
  availableWorkspaces,
  user,
  isTeen,
}: {
  activeWorkspace?: Workspace | null;
  availableWorkspaces?: Workspace[];
  user: SessionUser;
  isTeen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const planTier = usePlanTier();
  const isAdmin = useIsAdmin();
  const ws = activeWorkspace;
  const d = useT();

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg hover:bg-novaArc-elements-item-backgroundActive transition-colors text-left"
        aria-haspopup="true"
        aria-expanded={open}
      >
        {/* Avatar/initials */}
        {user.avatarUrl ? (
          <img
            src={user.avatarUrl}
            alt={user.displayName}
            className="w-8 h-8 rounded-full object-cover flex-shrink-0"
          />
        ) : (
          <div className="w-8 h-8 rounded-full bg-accent/20 flex items-center justify-center flex-shrink-0">
            <span className="text-accent text-sm font-semibold">
              {user.displayName.charAt(0).toUpperCase()}
            </span>
          </div>
        )}

        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-novaArc-elements-textPrimary truncate leading-none mb-0.5">
            {ws?.name ?? user.displayName}
          </p>
          <PlanBadge tier={planTier} />
          {isTeen && (
            <span className="inline-flex items-center gap-0.5 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-accent/15 text-accent mt-0.5">
              TEEN BUILDER ✦
            </span>
          )}
        </div>

        <div className="i-ph:caret-up-down-bold text-novaArc-elements-textSecondary w-4 h-4 flex-shrink-0" />
      </button>

      {open && (
        <>
          {/* Click-outside overlay */}
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />

          <div className="absolute left-0 top-full mt-1 w-full z-20 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 shadow-xl overflow-hidden">
            {/* User info header */}
            <div className="px-3 py-2.5 border-b border-novaArc-elements-borderColor">
              <p className="text-sm font-medium text-novaArc-elements-textPrimary truncate">{user.displayName}</p>
              <p className="text-xs text-novaArc-elements-textSecondary truncate">{user.email}</p>
            </div>

            {/* Profile links */}
            <div className="py-1">
              <a
                href="/profile"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 px-3 py-2 text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
              >
                <div className="i-ph:user-circle-bold w-4 h-4" />
                <span>{d.nav.profile}</span>
              </a>
              <a
                href="/settings"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 px-3 py-2 text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
              >
                <div className="i-ph:gear-bold w-4 h-4" />
                <span>{d.nav.settings}</span>
              </a>
              {isAdmin && (
                <a
                  href="/admin"
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-2.5 px-3 py-2 text-sm text-purple-400 hover:text-purple-300 hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                >
                  <div className="i-ph:shield-star-bold w-4 h-4" />
                  <span>{d.nav.adminPanel}</span>
                </a>
              )}
            </div>

            {/* Workspace switcher (only if multiple workspaces) */}
            {availableWorkspaces && availableWorkspaces.length > 1 && (
              <div className="border-t border-novaArc-elements-borderColor py-1">
                <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-novaArc-elements-textSecondary">
                  {d.nav.workspaces}
                </p>
                {availableWorkspaces.map((w) => (
                  <button
                    key={w.id}
                    className={classNames(
                      'w-full flex items-center gap-2 px-3 py-2 text-sm hover:bg-novaArc-elements-item-backgroundActive transition-colors',
                      w.isActive ? 'text-novaArc-elements-textPrimary' : 'text-novaArc-elements-textSecondary',
                    )}
                    onClick={() => {
                      fetch('/api/me/workspaces', {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ workspaceId: w.id }),
                      }).then(() => window.location.reload());
                      setOpen(false);
                    }}
                  >
                    <span className="flex-1 truncate">{w.name}</span>
                    <PlanBadge tier={w.planTier} />
                    {w.isActive && <div className="i-ph:check-bold w-3.5 h-3.5 text-accent" />}
                  </button>
                ))}
              </div>
            )}

            {/* Sign out */}
            <div className="border-t border-novaArc-elements-borderColor py-1">
              <Form method="post" action="/api/auth/logout">
                <button
                  type="submit"
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-sm text-red-400 hover:text-red-300 hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                >
                  <div className="i-ph:sign-out-bold w-4 h-4" />
                  <span>{d.nav.signOut}</span>
                </button>
              </Form>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function ShellNavLink({ item, badge, collapsed }: { item: NavItem; badge?: number; collapsed?: boolean }) {
  const navigation = useNavigation();
  const isLoading = navigation.location?.pathname === item.href;

  if (item.external) {
    return (
      <a
        href={item.href}
        target="_blank"
        rel="noopener noreferrer"
        title={collapsed ? item.label : undefined}
        className={classNames(
          'flex items-center rounded-lg text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors group',
          collapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-3 py-2',
        )}
      >
        <div className={classNames(item.icon, 'w-4 h-4 flex-shrink-0')} />
        {!collapsed && <span className="truncate">{item.label}</span>}
        {!collapsed && (
          <div className="i-ph:arrow-square-out-bold w-3 h-3 ml-auto opacity-0 group-hover:opacity-60 transition-opacity" />
        )}
      </a>
    );
  }

  return (
    <NavLink
      to={item.href}
      end={item.href === '/'}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        classNames(
          'flex items-center rounded-lg text-sm transition-colors relative',
          collapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-3 py-2',
          isActive
            ? 'bg-novaArc-elements-item-backgroundActive text-novaArc-elements-textPrimary font-medium'
            : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
          isLoading ? 'opacity-60' : '',
        )
      }
    >
      {item.emoji ? (
        <span className="w-4 h-4 flex-shrink-0 flex items-center justify-center text-sm leading-none">{item.emoji}</span>
      ) : (
        <div className={classNames(item.icon, 'w-4 h-4 flex-shrink-0')} />
      )}
      {!collapsed && <span className="truncate flex-1">{item.label}</span>}
      {!!badge && badge > 0 &&
        (collapsed ? (
          <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-accent" />
        ) : (
          <span className="ml-auto flex-shrink-0 min-w-[18px] h-[18px] flex items-center justify-center rounded-full bg-accent text-white text-[10px] font-bold px-1 leading-none">
            {badge > 99 ? '99+' : badge}
          </span>
        ))}
    </NavLink>
  );
}

// ── Notification bell dropdown ────────────────────────────────────────────────

function NotificationBell({ initialCount, collapsed }: { initialCount: number; collapsed?: boolean }) {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(false);
  const [count, setCount] = useState(initialCount);
  const panelRef = useRef<HTMLDivElement>(null);
  const d = useT();

  // Sync count from server-side prop when navigating
  useEffect(() => setCount(initialCount), [initialCount]);

  const fetchNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/me/notifications');
      if (res.ok) {
        const data = (await res.json()) as Notification[];
        setNotifications(data);
        setCount(data.filter((n) => !n.read).length);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const markRead = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return;
    await fetch('/api/me/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    setNotifications((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, read: true } : n)));
    setCount((prev) => Math.max(0, prev - ids.length));
  }, []);

  const handleOpen = useCallback(() => {
    setOpen((v) => !v);
    if (!open) fetchNotifications();
  }, [open, fetchNotifications]);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  function timeAgo(iso: string): string {
    const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  }

  return (
    <div className="relative" ref={panelRef}>
      <button
        onClick={handleOpen}
        aria-label={d.nav.notifications}
        title={collapsed ? d.nav.notifications : undefined}
        className={classNames(
          'relative flex items-center w-full rounded-lg text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors mb-2',
          collapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-3 py-2',
        )}
      >
        <div className="i-ph:bell-bold w-4 h-4 flex-shrink-0" />
        {!collapsed && <span>{d.nav.notifications}</span>}
        {count > 0 &&
          (collapsed ? (
            <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-accent" />
          ) : (
            <span className="ml-auto flex-shrink-0 min-w-[18px] h-[18px] flex items-center justify-center rounded-full bg-accent text-white text-[10px] font-bold px-1 leading-none">
              {count > 99 ? '99+' : count}
            </span>
          ))}
      </button>

      {open && (
        <div className="absolute bottom-full left-0 mb-1 w-80 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 shadow-2xl z-50 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-novaArc-elements-borderColor">
            <span className="text-sm font-semibold text-novaArc-elements-textPrimary">{d.nav.notifications}</span>
            {notifications.some((n) => !n.read) && (
              <button
                onClick={() => markRead(notifications.filter((n) => !n.read).map((n) => n.id))}
                className="text-xs text-accent hover:text-accent/80 transition-colors"
              >
                {d.nav.markAllRead}
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto">
            {loading && (
              <div className="px-4 py-6 text-center text-sm text-novaArc-elements-textSecondary">{d.nav.loading}</div>
            )}
            {!loading && notifications.length === 0 && (
              <div className="px-4 py-8 text-center">
                <div className="i-ph:bell-slash-bold w-8 h-8 text-novaArc-elements-textSecondary mx-auto mb-2" />
                <p className="text-sm text-novaArc-elements-textSecondary">{d.nav.noNotifications}</p>
              </div>
            )}
            {!loading && notifications.map((n) => (
              <div
                key={n.id}
                className={classNames(
                  'px-4 py-3 border-b border-novaArc-elements-borderColor last:border-0 transition-colors',
                  n.read ? 'opacity-60' : 'bg-accent/5',
                )}
              >
                <div className="flex items-start gap-3">
                  <div className="i-ph:envelope-simple-bold w-4 h-4 text-accent flex-shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-novaArc-elements-textPrimary leading-snug">{n.title}</p>
                    <p className="text-xs text-novaArc-elements-textSecondary mt-0.5 leading-snug">{n.body}</p>
                    <div className="flex items-center gap-2 mt-1.5">
                      <span className="text-[10px] text-novaArc-elements-textSecondary">{timeAgo(n.createdAt)}</span>
                      {n.data?.project_id && (
                        <Link
                          to="/projects/shared"
                          onClick={() => { markRead([n.id]); setOpen(false); }}
                          className="text-[10px] text-accent hover:text-accent/80 font-medium transition-colors"
                        >
                          {d.nav.viewInvite}
                        </Link>
                      )}
                    </div>
                  </div>
                  {!n.read && (
                    <button
                      onClick={() => markRead([n.id])}
                      aria-label={d.nav.markAsRead}
                      className="flex-shrink-0 w-2 h-2 rounded-full bg-accent mt-1.5 hover:opacity-70 transition-opacity"
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Main AppShell ─────────────────────────────────────────────────────────────

export function AppShell({ user: userProp, activeWorkspace, availableWorkspaces, pendingNotifCount = 0, pinnedAgents = [], children }: AppShellProps) {
  const contextUser = useAuth();
  const user = userProp ?? contextUser;
  const d = useT();
  const isKids = useStore(kidsModeStore);
  const isTeen = useStore(teenModeStore);
  const collapsed = useStore(sidebarCollapsedStore);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-novaArc-elements-background-depth-1">
      {/* Sidebar — collapsible; border flipped to left in RTL via .sidebar-main-border */}
      <aside
        className={classNames(
          'flex flex-col flex-shrink-0 sidebar-main-border border-r border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-y-auto overflow-x-hidden transition-[width] duration-200 ease-in-out',
          collapsed ? 'w-16' : 'w-60',
        )}
      >
        {/* Logo + collapse toggle */}
        <div
          className={classNames(
            'flex items-center py-4 border-b border-novaArc-elements-borderColor flex-shrink-0',
            collapsed ? 'flex-col gap-2 px-2' : 'gap-2 px-4 justify-between',
          )}
        >
          <a href="/" className="flex items-center gap-2 min-w-0" title="NovaArc">
            <span className="flex items-center justify-center w-6 h-6 rounded-[5px] bg-accent-600 flex-shrink-0" aria-hidden="true">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M7.398 9.091h-3.58L10.364 2 8.602 6.909h3.58L5.636 14l1.762-4.909Z" fill="white" />
              </svg>
            </span>
            {!collapsed && (
              <>
                <span className="text-lg font-bold italic text-accent">NovaArc</span>
                {isTeen && <span className="text-sm font-bold italic text-accent/60 -ml-0.5" style={{fontFamily: 'Georgia, serif'}}>Teen</span>}
              </>
            )}
          </a>
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="flex items-center justify-center w-7 h-7 rounded-lg text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors flex-shrink-0"
          >
            <div className={classNames(collapsed ? 'i-ph:sidebar-simple-bold' : 'i-ph:sidebar-simple-fill', 'w-4 h-4')} />
          </button>
        </div>

        {/* Workspace switcher (hidden when collapsed) */}
        {!collapsed && (
          <div className="px-2 py-2 border-b border-novaArc-elements-borderColor flex-shrink-0">
            {user ? (
              <WorkspaceSwitcher
                user={user}
                activeWorkspace={activeWorkspace}
                availableWorkspaces={availableWorkspaces}
                isTeen={isTeen}
              />
            ) : (
              /* Loading skeleton */
              <div className="h-12 rounded-lg bg-novaArc-elements-background-depth-3 animate-pulse mx-1" />
            )}
          </div>
        )}

        {/* Nav links */}
        <nav
          className={classNames('flex-1 py-3 flex flex-col gap-0.5', collapsed ? 'px-2' : 'px-2')}
          aria-label={d.nav.mainNav}
        >
          {NAV_ITEMS.map((item) => (
            <ShellNavLink
              key={item.id}
              item={{ ...item, label: d.nav[item.label as keyof typeof d.nav] as string }}
              badge={item.id === 'shared' ? pendingNotifCount : undefined}
              collapsed={collapsed}
            />
          ))}
          {/* Teen-only nav items */}
          {isTeen && (
            <>
              <ShellNavLink key="creative-hub" item={{ id: 'creative-hub', label: d.home.teenCreativeHub, href: '/projects', icon: 'i-ph:sparkle-bold' }} collapsed={collapsed} />
              <ShellNavLink key="challenges" item={{ id: 'challenges', label: d.home.teenChallenges, href: '/projects', icon: 'i-ph:game-controller-bold' }} collapsed={collapsed} />
            </>
          )}

          {/* Pinned agents */}
          {pinnedAgents.length > 0 && (
            <>
              {!collapsed && (
                <div className="px-3 pt-4 pb-1 text-[10px] font-semibold uppercase tracking-wide text-novaArc-elements-textTertiary">
                  Pinned agents
                </div>
              )}
              {pinnedAgents.map((a) => (
                <ShellNavLink
                  key={`pinned-${a.id}`}
                  item={{
                    id: `pinned-${a.id}`,
                    label: a.name,
                    href: a.requiresBrowser ? `/agents/${a.id}/run` : `/agents/${a.id}/chat`,
                    icon: a.avatar.startsWith('i-') ? a.avatar : 'i-ph:robot-bold',
                    emoji: a.avatar.startsWith('i-') ? undefined : a.avatar,
                  }}
                  collapsed={collapsed}
                />
              ))}
            </>
          )}
        </nav>

        {/* Bottom: notifications + settings + social + theme */}
        <div className="flex-shrink-0 border-t border-novaArc-elements-borderColor px-2 py-3">
          <NotificationBell initialCount={pendingNotifCount} collapsed={collapsed} />
          <NavLink
            to="/settings"
            title={collapsed ? d.nav.settings : undefined}
            className={({ isActive }) =>
              classNames(
                'flex items-center rounded-lg text-sm transition-colors mb-2',
                collapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-3 py-2',
                isActive
                  ? 'bg-novaArc-elements-item-backgroundActive text-novaArc-elements-textPrimary font-medium'
                  : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
              )
            }
          >
            <div className="i-ph:gear-bold w-4 h-4 flex-shrink-0" />
            {!collapsed && <span>{d.nav.settings}</span>}
          </NavLink>

          {/* Sign out — visible directly in sidebar */}
          <Form method="post" action="/api/auth/logout" className="contents">
            <button
              type="submit"
              title={collapsed ? d.nav.signOut : undefined}
              className={classNames(
                'w-full flex items-center rounded-lg text-sm bg-transparent border-0 text-novaArc-elements-textSecondary hover:text-red-400 hover:bg-red-500/10 transition-colors mb-3',
                collapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-3 py-2',
              )}
            >
              <div className="i-ph:sign-out-bold w-4 h-4 flex-shrink-0" />
              {!collapsed && <span>{d.nav.signOut}</span>}
            </button>
          </Form>

          {/* Language picker (hidden when collapsed — needs width) */}
          {!collapsed && <ClientOnly>{() => <LanguagePicker />}</ClientOnly>}

          {/* Teen XP progress bar */}
          {isTeen && !collapsed && (
            <div className="px-3 pt-2 pb-1">
              <div className="flex items-center justify-between mb-0.5">
                <div>
                  <p className="text-xs font-semibold text-novaArc-elements-textPrimary">{d.home.teenLevelUp}</p>
                  <p className="text-[10px] text-novaArc-elements-textTertiary">{d.home.teenLevelUpSub}</p>
                </div>
                <div className="w-7 h-7 rounded-full bg-accent flex items-center justify-center flex-shrink-0">
                  <svg viewBox="0 0 20 20" fill="white" className="w-4 h-4"><path d="M10 1.5 L11.8 7H17.5L12.8 10.4 L14.6 16 L10 12.6 L5.4 16 L7.2 10.4 L2.5 7H8.2Z" /></svg>
                </div>
              </div>
              <div className="h-1.5 bg-novaArc-elements-bg-depth-3 rounded-full overflow-hidden">
                <div className="h-full bg-accent rounded-full" style={{ width: '65%' }} />
              </div>
              <p className="text-[10px] text-novaArc-elements-textTertiary mt-0.5 text-right">{d.home.teenXP(650)}</p>
            </div>
          )}

          <div className={classNames('flex items-center', collapsed ? 'justify-center' : 'justify-between px-3')}>
            {!collapsed && (
              <div className="flex items-center gap-3">
                {SOCIAL_LINKS.map((s) => (
                  <a
                    key={s.id}
                    href={s.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={s.label}
                    className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
                  >
                    <div className={classNames(s.icon, 'w-4 h-4')} />
                  </a>
                ))}
              </div>
            )}
            <ThemeSwitch />
          </div>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 overflow-y-auto relative">
        {isKids && <ClientOnly>{() => <KidsDecorations />}</ClientOnly>}
        {isTeen && <ClientOnly>{() => <TeenDecorations />}</ClientOnly>}
        {children}
      </main>
    </div>
  );
}
