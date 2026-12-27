import { useEffect } from 'react';
import { Link } from '@remix-run/react';
import { classNames } from '~/utils/classNames';
import styles from './terminal.module.scss';

/**
 * Slide-in navigation drawer for the full-screen robotics workspace. The workspace
 * lives outside the app shell (no sidebar), so this gives the user a quick way to
 * fold/open navigation, switch between build sessions (for parallel work), and jump
 * Home / Projects / Marketing / Robotics without leaving the terminal aesthetic.
 */

interface SessionLink {
  id: string;
  title: string;
  phase: string;
  updatedAt: string;
}

const NAV: Array<{ label: string; href: string; icon: string; color?: string }> = [
  { label: 'Home', href: '/', icon: 'i-ph:house-bold' },
  { label: 'Projects', href: '/projects', icon: 'i-ph:folder-bold', color: '#0ea5e9' },
  { label: 'Robotics', href: '/robotics', icon: 'i-ph:robot-bold', color: '#f59e0b' },
  { label: 'Marketing', href: '/marketing', icon: 'i-ph:megaphone-bold', color: '#d946ef' },
  { label: 'Starred', href: '/projects/starred', icon: 'i-ph:star-bold' },
  { label: 'Recent', href: '/projects/recent', icon: 'i-ph:clock-bold' },
  { label: 'Help', href: '/help', icon: 'i-ph:question-bold' },
];

export function RoboticsNavDrawer({
  open,
  onClose,
  onCompanion,
  sessions = [],
  currentId,
}: {
  open: boolean;
  onClose: () => void;
  onCompanion?: () => void;
  sessions?: SessionLink[];
  currentId?: string;
}) {
  // Close on Escape.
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
      {/* Scrim */}
      <div
        className="fixed inset-0 z-40 transition-opacity"
        style={{
          background: 'rgba(0,0,0,0.5)',
          opacity: open ? 1 : 0,
          pointerEvents: open ? 'auto' : 'none',
        }}
        onClick={onClose}
        aria-hidden
      />

      {/* Panel */}
      <aside
        className={classNames(styles.rterm, 'fixed top-0 left-0 z-50 h-full w-64 flex flex-col transition-transform')}
        style={{
          background: 'var(--rt-bg-1)',
          borderRight: '1px solid var(--rt-border)',
          transform: open ? 'translateX(0)' : 'translateX(-100%)',
        }}
        aria-hidden={!open}
      >
        <div className="flex items-center justify-between px-4 h-14 border-b" style={{ borderColor: 'var(--rt-border)' }}>
          <Link to="/" className="flex items-center gap-2" onClick={onClose}>
            <div
              className="w-7 h-7 rounded-lg flex items-center justify-center"
              style={{ background: 'var(--rt-bg-2)', border: '1px solid var(--rt-border)' }}
            >
              <div className="i-ph:cpu-bold w-4 h-4" style={{ color: 'var(--rt-accent)' }} />
            </div>
            <span className={classNames(styles.label, 'text-sm')} style={{ color: 'var(--rt-text)' }}>
              NovaArc
            </span>
          </Link>
          <button onClick={onClose} className="p-1 rounded hover:bg-white/5" title="Close" style={{ color: 'var(--rt-text-3)' }}>
            <div className="i-ph:x-bold w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-2">
          {NAV.map((item) => (
            <Link
              key={item.href}
              to={item.href}
              onClick={onClose}
              className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm hover:bg-white/5"
              style={{ color: 'var(--rt-text-2)' }}
            >
              <div className={classNames(item.icon, 'w-4 h-4')} style={{ color: item.color ?? 'var(--rt-text-3)' }} />
              {item.label}
            </Link>
          ))}

          {sessions.length > 0 && (
            <div className="mt-3 pt-3" style={{ borderTop: '1px solid var(--rt-border)' }}>
              <div
                className="flex items-center justify-between px-3 mb-1"
                style={{ color: 'var(--rt-text-3)' }}
              >
                <span className={classNames(styles.label, 'text-[11px]')}>Sessions</span>
                <span className="text-[10px]">{sessions.length}</span>
              </div>
              {sessions.map((s) => {
                const active = s.id === currentId;
                return (
                  <Link
                    key={s.id}
                    to={`/robotics/${s.id}`}
                    onClick={onClose}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm hover:bg-white/5"
                    style={{
                      color: active ? 'var(--rt-text)' : 'var(--rt-text-2)',
                      background: active ? 'var(--rt-bg-2)' : 'transparent',
                    }}
                    title={s.title}
                  >
                    <div
                      className={classNames('i-ph:cube-bold w-3.5 h-3.5 flex-shrink-0')}
                      style={{ color: active ? 'var(--rt-accent)' : 'var(--rt-text-3)' }}
                    />
                    <span className="truncate flex-1">{s.title}</span>
                    {active && <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: 'var(--rt-accent)' }} />}
                  </Link>
                );
              })}
            </div>
          )}
        </nav>

        <div className="p-2 border-t space-y-2" style={{ borderColor: 'var(--rt-border)' }}>
          {onCompanion && (
            <button
              onClick={() => {
                onClose();
                onCompanion();
              }}
              className={classNames(styles.btnGhost, 'w-full justify-center')}
              title="Start a new build (e.g. a mobile app) that reuses this project's memory"
            >
              <div className="i-ph:link-bold w-4 h-4" />
              Build companion app
            </button>
          )}
          <Link
            to="/robotics/new"
            onClick={onClose}
            className={classNames(styles.btnPrimary, 'w-full justify-center')}
          >
            <div className="i-ph:plus-bold w-4 h-4" />
            New session
          </Link>
        </div>
      </aside>
    </>
  );
}
