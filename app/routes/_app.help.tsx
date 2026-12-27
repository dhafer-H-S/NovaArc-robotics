/**
 * _app.help.tsx — Docs & Help Center layout
 * Wraps all /help/* routes with a persistent docs sidebar
 */
import { Outlet, NavLink, useLocation } from '@remix-run/react';
import { classNames } from '~/utils/classNames';

const DOC_SECTIONS = [
  {
    heading: 'Getting started',
    items: [
      { label: 'What is NovaArc?', to: '/help/getting-started' },
      { label: 'Your first project', to: '/help/first-project' },
      { label: 'Keyboard shortcuts', to: '/help/shortcuts' },
    ],
  },
  {
    heading: 'Editor & workspace',
    items: [
      { label: 'Code editor guide', to: '/help/editor' },
      { label: 'Projects & sharing', to: '/help/projects' },
    ],
  },
  {
    heading: 'Tokens & billing',
    items: [
      { label: 'How tokens work', to: '/help/tokens' },
      { label: 'Plans & pricing', to: '/pricing' },
    ],
  },
  {
    heading: 'Connectors (MCP)',
    items: [
      { label: 'MCP overview', to: '/help/connectors' },
      { label: 'Connect GitHub', to: '/settings/applications' },
    ],
  },
  {
    heading: 'Troubleshooting',
    items: [
      { label: 'Common issues', to: '/help/troubleshooting' },
    ],
  },
];

export default function HelpLayout() {
  const location = useLocation();
  const isHub = location.pathname === '/help' || location.pathname === '/help/';

  return (
    <div className="flex h-full">
      {/* Docs sidebar */}
      <aside className="hidden md:flex flex-col w-56 flex-shrink-0 border-r border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-y-auto py-6 px-3">
        <NavLink
          to="/help"
          end
          className={({ isActive }) => classNames(
            'flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-semibold mb-4 transition-colors',
            isActive && isHub
              ? 'bg-novaArc-elements-item-backgroundActive text-novaArc-elements-textPrimary'
              : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary',
          )}
        >
          <div className="i-ph:book-open-bold w-4 h-4" />
          Help Center
        </NavLink>

        <div className="flex flex-col gap-5">
          {DOC_SECTIONS.map((section) => (
            <div key={section.heading}>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-novaArc-elements-textSecondary px-3 mb-1.5">
                {section.heading}
              </p>
              <ul className="flex flex-col gap-0.5">
                {section.items.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      className={({ isActive }) => classNames(
                        'block px-3 py-1.5 rounded-lg text-sm transition-colors',
                        isActive
                          ? 'bg-novaArc-elements-item-backgroundActive text-novaArc-elements-textPrimary font-medium'
                          : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
                      )}
                    >
                      {item.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </aside>

      {/* Main content */}
      <div className="flex-1 overflow-y-auto">
        <Outlet />
      </div>
    </div>
  );
}
