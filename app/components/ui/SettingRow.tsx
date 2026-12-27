/**
 * SettingRow.tsx — Reusable label + description + control layout for settings pages.
 *
 * Usage:
 *   <SettingRow label="Dark mode" description="Use dark colour scheme.">
 *     <Toggle ... />
 *   </SettingRow>
 *
 * The control (right column) is whatever is passed as children.
 */
import { classNames } from '~/utils/classNames';

interface SettingRowProps {
  /** Primary label shown in bold. */
  label: string;
  /** Optional secondary description shown below the label. */
  description?: string;
  /** The control element (toggle, select, input, etc.) rendered on the right. */
  children: React.ReactNode;
  /** Extra classes for the outer container. */
  className?: string;
  /**
   * Visually separate from the next row with a bottom border.
   * Defaults to true.
   */
  divider?: boolean;
  /** htmlFor — links the label to a form control by id. */
  htmlFor?: string;
}

export function SettingRow({
  label,
  description,
  children,
  className,
  divider = true,
  htmlFor,
}: SettingRowProps) {
  const LabelEl = htmlFor ? 'label' : 'div';

  return (
    <div
      className={classNames(
        'flex items-start justify-between gap-6 py-4',
        divider && 'border-b border-novaArc-elements-borderColor',
        className,
      )}
    >
      {/* Left: label + description */}
      <div className="flex-1 min-w-0">
        <LabelEl
          {...(htmlFor ? { htmlFor } : {})}
          className="block text-sm font-medium text-novaArc-elements-textPrimary cursor-pointer select-none"
        >
          {label}
        </LabelEl>
        {description && (
          <p className="mt-0.5 text-xs text-novaArc-elements-textSecondary leading-snug">
            {description}
          </p>
        )}
      </div>

      {/* Right: control */}
      <div className="flex-shrink-0 flex items-center">{children}</div>
    </div>
  );
}
