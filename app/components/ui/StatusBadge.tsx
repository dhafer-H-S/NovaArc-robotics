/**
 * StatusBadge.tsx — Coloured status indicator chip.
 *
 * Usage:
 *   <StatusBadge status="active" />
 *   <StatusBadge status="archived" dot={false} />
 *   <StatusBadge status="pending" label="Awaiting approval" />
 *
 * Predefined statuses: active, inactive, pending, archived, error, warning, success.
 * Any other string falls through to the default (neutral) style.
 */
import { classNames } from '~/utils/classNames';

type Status =
  | 'active'
  | 'inactive'
  | 'pending'
  | 'archived'
  | 'error'
  | 'warning'
  | 'success'
  | string;

interface StatusBadgeProps {
  status: Status;
  /** Override the display label (defaults to capitalised status string). */
  label?: string;
  /** Show the leading dot. Defaults to true. */
  dot?: boolean;
  /** Size variant. */
  size?: 'sm' | 'md';
  className?: string;
}

const STATUS_STYLES: Record<string, { badge: string; dot: string }> = {
  active:   { badge: 'bg-green-500/10 text-green-500',  dot: 'bg-green-500' },
  success:  { badge: 'bg-green-500/10 text-green-500',  dot: 'bg-green-500' },
  inactive: { badge: 'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary', dot: 'bg-novaArc-elements-textTertiary' },
  pending:  { badge: 'bg-yellow-500/10 text-yellow-500', dot: 'bg-yellow-500' },
  warning:  { badge: 'bg-orange-500/10 text-orange-400', dot: 'bg-orange-400' },
  archived: { badge: 'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textTertiary', dot: 'bg-novaArc-elements-textTertiary' },
  error:    { badge: 'bg-red-500/10 text-red-500',       dot: 'bg-red-500' },
};

const DEFAULT_STYLE = {
  badge: 'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary',
  dot:   'bg-novaArc-elements-textTertiary',
};

const SIZE_CLASSES: Record<string, { badge: string; dot: string }> = {
  sm: { badge: 'px-1.5 py-0.5 text-[10px] gap-1',   dot: 'w-1.5 h-1.5' },
  md: { badge: 'px-2.5 py-0.5 text-xs gap-1.5',      dot: 'w-2 h-2' },
};

function defaultLabel(status: Status): string {
  if (!status) return '';
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export function StatusBadge({
  status,
  label,
  dot = true,
  size = 'md',
  className,
}: StatusBadgeProps) {
  const style = STATUS_STYLES[status] ?? DEFAULT_STYLE;
  const sz = SIZE_CLASSES[size];

  return (
    <span
      className={classNames(
        'inline-flex items-center rounded-full font-medium',
        style.badge,
        sz.badge,
        className,
      )}
    >
      {dot && (
        <span
          className={classNames('rounded-full flex-shrink-0', style.dot, sz.dot)}
          aria-hidden="true"
        />
      )}
      {label ?? defaultLabel(status)}
    </span>
  );
}
