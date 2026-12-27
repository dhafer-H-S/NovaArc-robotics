import { useEffect, useRef, useState } from 'react';
import { classNames } from '~/utils/classNames';

interface ProjectSettingsMenuProps {
  projectId?: string;
  onClose: () => void;
  anchorRef: React.RefObject<HTMLButtonElement>;
}

const MAIN_ITEMS = [
  { icon: 'i-ph:chart-bar', label: 'Analytics', href: '/settings' },
  { icon: 'i-ph:lightbulb', label: 'Knowledge', href: '/settings/knowledge' },
  { icon: 'i-ph:plugs-connected', label: 'Connectors', href: '/settings/connectors' },
];

const INTEGRATIONS = [
  {
    icon: 'i-ph:credit-card',
    label: 'Stripe',
    description: 'Add payments to your project',
    href: '/settings/addons',
  },
  {
    icon: 'i-ph:database',
    label: 'NovaArc Database',
    description: 'To add a database, ask NovaArc',
    href: undefined, // opens via chat
  },
];

export function ProjectSettingsMenu({ projectId, onClose, anchorRef }: ProjectSettingsMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node) &&
        anchorRef.current &&
        !anchorRef.current.contains(e.target as Node)
      ) {
        onClose();
      }
    };

    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onClose, anchorRef]);

  return (
    <div
      ref={menuRef}
      className="absolute right-0 top-full mt-1 w-56 bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-xl shadow-2xl z-[100] overflow-hidden"
      style={{ boxShadow: '0 8px 32px rgba(0,0,0,0.28)' }}
    >
      {/* Main items */}
      <div className="py-1">
        {MAIN_ITEMS.map((item) => (
          <a
            key={item.label}
            href={item.href}
            className="flex items-center gap-3 px-3 py-2.5 text-sm text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
            onClick={onClose}
          >
            <div className={classNames(item.icon, 'text-base flex-shrink-0 text-novaArc-elements-textSecondary')} />
            <span>{item.label}</span>
          </a>
        ))}

        <div className="border-t border-novaArc-elements-borderColor my-1" />

        <a
          href={projectId ? `/projects/${projectId}` : '/projects'}
          className="flex items-center gap-3 px-3 py-2.5 text-sm text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
          onClick={onClose}
        >
          <div className="i-ph:gear text-base flex-shrink-0 text-novaArc-elements-textSecondary" />
          <span className="flex-1">All project settings</span>
          <div className="i-ph:arrow-right text-xs text-novaArc-elements-textTertiary" />
        </a>

        {/* Download ZIP */}
        {projectId && (
          <button
            onClick={async () => {
              if (downloading) return;
              setDownloading(true);
              try {
                const res = await fetch(`/api/projects/${projectId}/download`, { method: 'POST' });
                if (!res.ok) throw new Error('Download failed');
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `project-${projectId}.zip`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
              } catch {
                alert('Download failed. Please try again.');
              } finally {
                setDownloading(false);
                onClose();
              }
            }}
            className="flex items-center gap-3 w-full px-3 py-2.5 text-left text-sm text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
          >
            <div
              className={classNames(
                'text-base flex-shrink-0 text-novaArc-elements-textSecondary',
                downloading ? 'i-svg-spinners:90-ring-with-bg' : 'i-ph:download-simple',
              )}
            />
            <span className="flex-1">{downloading ? 'Downloading…' : 'Download ZIP'}</span>
          </button>
        )}
      </div>

      {/* Integrations section */}
      <div className="border-t border-novaArc-elements-borderColor">
        <div className="px-3 pt-2 pb-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-novaArc-elements-textTertiary">
            Integrations
          </span>
        </div>
        {INTEGRATIONS.map((item) => (
          <button
            key={item.label}
            onClick={() => {
              onClose();
              if (item.href) window.location.href = item.href;
            }}
            className="flex items-center gap-3 w-full px-3 py-2.5 text-left hover:bg-novaArc-elements-item-backgroundActive transition-colors"
          >
            <div className="flex items-center justify-center w-7 h-7 rounded-md bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor flex-shrink-0">
              <div className={classNames(item.icon, 'text-sm text-novaArc-elements-textPrimary')} />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-medium text-novaArc-elements-textPrimary">{item.label}</div>
              <div className="text-xs text-novaArc-elements-textSecondary truncate">{item.description}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
