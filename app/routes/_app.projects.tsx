/**
 * _app.projects.tsx — Layout route for all /projects/* pages.
 *
 * Renders a shared sub-nav tab bar (All / Starred / Recent / Shared)
 * above the Outlet, so each child route only needs to render its own content.
 *
 * Route hierarchy:
 *   _app.projects.tsx              ← this file (tab shell)
 *     _app.projects._index.tsx    →  /projects          (All)
 *     _app.projects.starred.tsx   →  /projects/starred  (Starred)
 *     _app.projects.recent.tsx    →  /projects/recent   (Recent)
 *     _app.projects.shared.tsx    →  /projects/shared   (Shared with you)
 *     _app.projects.$id.tsx       →  /projects/:id      (Detail — no tab bar)
 */
import { NavLink, Outlet, useMatches } from '@remix-run/react';
import { classNames } from '~/utils/classNames';

const TABS = [
  { label: 'All projects', href: '/projects',         end: true },
  { label: 'Starred',      href: '/projects/starred', end: false },
  { label: 'Recent',       href: '/projects/recent',  end: false },
  { label: 'Shared',       href: '/projects/shared',  end: false },
] as const;

export default function ProjectsLayout() {
  // Hide tab bar on detail pages (_app.projects.$id)
  const matches = useMatches();
  const isDetailPage = matches.some((m) => m.id === 'routes/_app.projects.$id');

  return (
    <div className="flex flex-col h-full">
      {!isDetailPage && (
        <div className="flex-shrink-0 border-b border-novaArc-elements-borderColor px-6">
          <nav className="flex gap-1 -mb-px" aria-label="Projects tabs">
            {TABS.map((tab) => (
              <NavLink
                key={tab.href}
                to={tab.href}
                end={tab.end}
                className={({ isActive }) =>
                  classNames(
                    'px-4 py-3 text-sm font-medium border-b-2 transition-colors whitespace-nowrap',
                    isActive
                      ? 'border-accent text-novaArc-elements-textPrimary'
                      : 'border-transparent text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:border-novaArc-elements-borderColor',
                  )
                }
              >
                {tab.label}
              </NavLink>
            ))}
          </nav>
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        <Outlet />
      </div>
    </div>
  );
}
