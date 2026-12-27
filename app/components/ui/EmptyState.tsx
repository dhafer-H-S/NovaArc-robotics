/**
 * EmptyState.tsx — Reusable empty state with icon, heading, message, and optional CTA.
 *
 * Usage:
 *   <EmptyState
 *     icon="i-ph:folder-open-bold"
 *     title="No projects yet"
 *     description="Create your first project to get started."
 *     action={{ label: 'New project', href: '/projects/new' }}
 *   />
 *
 *   // With button action instead of link:
 *   <EmptyState
 *     icon="i-ph:star-bold"
 *     title="No starred projects"
 *     action={{ label: 'Browse projects', onClick: () => navigate('/projects') }}
 *   />
 */
import { Link } from '@remix-run/react';
import { classNames } from '~/utils/classNames';

interface EmptyStateAction {
  /** Button / link label. */
  label: string;
  /** If provided, renders a Remix <Link> to this path. */
  href?: string;
  /** If provided (and no href), renders a <button> with this handler. */
  onClick?: () => void;
  /** Optional icon class prepended to the label inside the CTA button. */
  icon?: string;
}

interface EmptyStateProps {
  /** Phosphor icon class, e.g. "i-ph:folder-open-bold". */
  icon?: string;
  /** Bold heading. */
  title: string;
  /** Secondary description below the heading. */
  description?: string;
  /** Primary CTA — rendered as a link or button. */
  action?: EmptyStateAction;
  /** Secondary CTA — rendered as a plain text link. */
  secondaryAction?: EmptyStateAction;
  /** Overall size variant. */
  size?: 'sm' | 'md' | 'lg';
  /** Extra class on the outer wrapper. */
  className?: string;
}

const SIZE_MAP = {
  sm: { icon: 'w-8 h-8',  title: 'text-sm',  desc: 'text-xs',  gap: 'gap-2', py: 'py-8' },
  md: { icon: 'w-10 h-10', title: 'text-base', desc: 'text-sm', gap: 'gap-3', py: 'py-12' },
  lg: { icon: 'w-14 h-14', title: 'text-lg',  desc: 'text-sm',  gap: 'gap-4', py: 'py-16' },
};

function CtaButton({ action, className }: { action: EmptyStateAction; className: string }) {
  const inner = (
    <>
      {action.icon && <span className={classNames(action.icon, 'flex-shrink-0')} aria-hidden="true" />}
      {action.label}
    </>
  );

  if (action.href) {
    return (
      <Link to={action.href} className={className}>
        {inner}
      </Link>
    );
  }

  return (
    <button type="button" onClick={action.onClick} className={className}>
      {inner}
    </button>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  size = 'md',
  className,
}: EmptyStateProps) {
  const sz = SIZE_MAP[size];

  return (
    <div
      className={classNames(
        'flex flex-col items-center justify-center text-center',
        sz.py,
        sz.gap,
        className,
      )}
    >
      {icon && (
        <span
          className={classNames(icon, sz.icon, 'text-novaArc-elements-textTertiary opacity-60')}
          aria-hidden="true"
        />
      )}

      <div className={classNames('flex flex-col items-center', size === 'sm' ? 'gap-0.5' : 'gap-1')}>
        <p className={classNames('font-semibold text-novaArc-elements-textPrimary', sz.title)}>
          {title}
        </p>
        {description && (
          <p className={classNames('text-novaArc-elements-textSecondary max-w-xs leading-snug', sz.desc)}>
            {description}
          </p>
        )}
      </div>

      {action && (
        <CtaButton
          action={action}
          className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text hover:bg-novaArc-elements-button-primary-backgroundHover text-sm font-medium transition-colors"
        />
      )}

      {secondaryAction && (
        <CtaButton
          action={secondaryAction}
          className="text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors underline-offset-2 hover:underline"
        />
      )}
    </div>
  );
}
