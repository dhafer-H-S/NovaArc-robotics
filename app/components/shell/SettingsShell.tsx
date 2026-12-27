/**
 * SettingsShell.tsx — Left sidebar + content panel for /settings/* routes.
 *
 * Spec: 23-app-shell-navigation.md
 * - Back button at top (navigates to previous app page)
 * - Section group "Personal Settings"
 * - Nav items: General, Subscription and Tokens, Applications,
 *              Cloud, Knowledge, Connectors (MCP), Add-on features
 */
import { NavLink, useNavigate } from '@remix-run/react';
import { classNames } from '~/utils/classNames';

// ── Settings nav items (ordered per spec) ────────────────────────────────────

interface SettingsNavItem {
  id: string;
  label: string;
  href: string;
  icon: string;
  soon?: boolean;
}

const SETTINGS_NAV_ITEMS: SettingsNavItem[] = [
  { id: 'general',      label: 'General',                href: '/settings',              icon: 'i-ph:sliders-bold' },
  { id: 'subscription', label: 'Subscription and Tokens', href: '/settings/subscription', icon: 'i-ph:credit-card-bold' },
  { id: 'applications', label: 'Applications',            href: '/settings/applications', icon: 'i-ph:squares-four-bold', soon: true },
  { id: 'cloud',        label: 'Cloud',                   href: '/settings/cloud',        icon: 'i-ph:cloud-bold', soon: true },
  { id: 'knowledge',    label: 'Knowledge',               href: '/settings/knowledge',    icon: 'i-ph:book-open-bold' },
  { id: 'connectors',   label: 'Connectors (MCP)',         href: '/settings/connectors',   icon: 'i-ph:plugs-connected-bold', soon: true },
  { id: 'addons',       label: 'Add-on features',          href: '/settings/addons',       icon: 'i-ph:puzzle-piece-bold', soon: true },
];

// ── Sub-components ────────────────────────────────────────────────────────────

function SettingsNavLink({ item }: { item: SettingsNavItem }) {
  if (item.soon) {
    return (
      <span className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-novaArc-elements-textTertiary cursor-not-allowed select-none opacity-60">
        <div className={classNames(item.icon, 'w-4 h-4 flex-shrink-0')} />
        <span className="truncate flex-1">{item.label}</span>
        <span className="text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-accent/15 text-accent">
          Soon
        </span>
      </span>
    );
  }

  return (
    <NavLink
      to={item.href}
      end={item.href === '/settings'}
      className={({ isActive }) =>
        classNames(
          'flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors',
          isActive
            ? 'bg-novaArc-elements-item-backgroundActive text-novaArc-elements-textPrimary font-medium'
            : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
        )
      }
    >
      <div className={classNames(item.icon, 'w-4 h-4 flex-shrink-0')} />
      <span className="truncate flex-1">{item.label}</span>
    </NavLink>
  );
}

// ── Main SettingsShell ────────────────────────────────────────────────────────

interface SettingsShellProps {
  children: React.ReactNode;
}

export function SettingsShell({ children }: SettingsShellProps) {
  const navigate = useNavigate();

  return (
    <div className="flex h-full w-full overflow-hidden bg-novaArc-elements-background-depth-1">
      {/* Settings sidebar */}
      <aside className="flex flex-col w-60 flex-shrink-0 border-r border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2">
        {/* Back button */}
        <div className="flex-shrink-0 px-2 py-3 border-b border-novaArc-elements-borderColor">
          <button
            onClick={() => navigate(-1)}
            className="flex items-center gap-2 px-3 py-2 w-full rounded-lg text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
          >
            <div className="i-ph:arrow-left-bold w-4 h-4 flex-shrink-0" />
            <span>Back</span>
          </button>
        </div>

        {/* Nav group */}
        <nav className="flex-1 overflow-y-auto px-2 py-4" aria-label="Settings navigation">
          <p className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-novaArc-elements-textSecondary select-none">
            Personal Settings
          </p>
          <div className="flex flex-col gap-0.5">
            {SETTINGS_NAV_ITEMS.map((item) => (
              <SettingsNavLink key={item.id} item={item} />
            ))}
          </div>
        </nav>
      </aside>

      {/* Main settings content */}
      <main className="flex-1 overflow-y-auto">
        {children}
      </main>
    </div>
  );
}
