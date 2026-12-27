import { useEffect } from 'react';
import { Link } from '@remix-run/react';
import { classNames } from '~/utils/classNames';

/**
 * Slide-in navigation drawer for full-screen surfaces that render outside the app
 * shell (e.g. the project builder at /chat/:id). Gives the user a quick way to open
 * navigation and jump Home / Projects / Robotics / Marketing without the sidebar.
 */

const NAV: Array<{ label: string; href: string; icon: string; color?: string }> = [
  { label: 'Home', href: '/', icon: 'i-ph:house-bold' },
  { label: 'Projects', href: '/projects', icon: 'i-ph:folder-bold', color: '#0ea5e9' },
  { label: 'Robotics', href: '/robotics', icon: 'i-ph:robot-bold', color: '#f59e0b' },
  { label: 'Marketing', href: '/marketing', icon: 'i-ph:megaphone-bold', color: '#d946ef' },
  { label: 'Starred', href: '/projects/starred', icon: 'i-ph:star-bold' },
  { label: 'Recently viewed', href: '/projects/recent', icon: 'i-ph:clock-bold' },
  { label: 'Settings', href: '/settings', icon: 'i-ph:gear-bold' },
  { label: 'Help', href: '/help', icon: 'i-ph:question-bold' },
];

export function NavDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <>
      {/* Scrim — above the Header's z-logo (998) so its logo can't bleed through. */}
      <div
        className="fixed inset-0 bg-black/50 transition-opacity"
        style={{ zIndex: 1000, opacity: open ? 1 : 0, pointerEvents: open ? 'auto' : 'none' }}
        onClick={onClose}
        aria-hidden
      />

      {/* Panel */}
      <aside
        className={classNames(
          'fixed top-0 left-0 h-full w-64 flex flex-col bg-novaArc-elements-background-depth-2 border-r border-novaArc-elements-borderColor transition-transform duration-200',
        )}
        style={{ zIndex: 1001, transform: open ? 'translateX(0)' : 'translateX(-100%)' }}
        aria-hidden={!open}
      >
        <div className="flex items-center justify-between px-4 h-16 border-b border-novaArc-elements-borderColor flex-shrink-0">
          <Link to="/" className="flex items-center gap-2" onClick={onClose}>
            <span className="flex items-center justify-center w-6 h-6 rounded-[5px] bg-accent-600" aria-hidden="true">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M7.398 9.091h-3.58L10.364 2 8.602 6.909h3.58L5.636 14l1.762-4.909Z" fill="white" />
              </svg>
            </span>
            <span className="text-lg font-bold italic text-accent">NovaArc</span>
          </Link>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
            title="Close"
            aria-label="Close navigation"
          >
            <div className="i-ph:x-bold w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-2">
          {NAV.map((item) => (
            <Link
              key={item.href}
              to={item.href}
              onClick={onClose}
              className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
            >
              <div className={classNames(item.icon, 'w-4 h-4 flex-shrink-0')} style={item.color ? { color: item.color } : undefined} />
              {item.label}
            </Link>
          ))}
        </nav>
      </aside>
    </>
  );
}
