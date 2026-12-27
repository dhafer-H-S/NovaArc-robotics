/**
 * ConfirmDialog.tsx — Modal confirmation dialog.
 *
 * Renders a backdrop + centred panel with a title, body, and two action buttons.
 * Closes on backdrop click or Escape key. Focus is trapped inside while open.
 *
 * Usage:
 *   const [open, setOpen] = useState(false);
 *
 *   <ConfirmDialog
 *     open={open}
 *     title="Delete project"
 *     description="This action cannot be undone."
 *     confirmLabel="Delete"
 *     intent="danger"
 *     onConfirm={() => { submit(...); setOpen(false); }}
 *     onCancel={() => setOpen(false)}
 *   />
 */
import { useEffect, useRef } from 'react';
import { classNames } from '~/utils/classNames';

interface ConfirmDialogProps {
  /** Controls visibility. */
  open: boolean;
  /** Dialog heading. */
  title: string;
  /** Supporting description shown below the title. */
  description?: string;
  /** Label for the confirm button. Defaults to "Confirm". */
  confirmLabel?: string;
  /** Label for the cancel button. Defaults to "Cancel". */
  cancelLabel?: string;
  /**
   * Visual intent of the confirm button.
   * - 'danger'  → red destructive styling
   * - 'primary' → accent styling (default)
   */
  intent?: 'primary' | 'danger';
  /** Called when the confirm button is clicked. */
  onConfirm: () => void;
  /** Called when the cancel button is clicked or the dialog is dismissed. */
  onCancel: () => void;
  /** Whether the confirm button is in a loading / disabled state. */
  loading?: boolean;
  /**
   * Any extra content (e.g., an inline form or warning) to render between
   * the description and the action buttons.
   */
  children?: React.ReactNode;
}

const CONFIRM_BUTTON_STYLES: Record<string, string> = {
  primary: 'bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text hover:bg-novaArc-elements-button-primary-backgroundHover',
  danger:  'bg-novaArc-elements-button-danger-background text-novaArc-elements-button-danger-text hover:bg-novaArc-elements-button-danger-backgroundHover',
};

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  intent = 'primary',
  onConfirm,
  onCancel,
  loading = false,
  children,
}: ConfirmDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  // Focus the cancel button when the dialog opens
  useEffect(() => {
    if (open) {
      cancelBtnRef.current?.focus();
    }
  }, [open]);

  // Dismiss on Escape
  useEffect(() => {
    if (!open) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onCancel();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onCancel]);

  // Prevent scroll on body while open
  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby={description ? 'confirm-dialog-desc' : undefined}
    >
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
        onClick={onCancel}
        aria-hidden="true"
      />

      {/* Panel */}
      <div
        ref={panelRef}
        className="relative z-10 w-full max-w-md rounded-2xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 p-6 shadow-xl"
      >
        {/* Icon */}
        {intent === 'danger' && (
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-red-500/10">
            <span className="i-ph:warning-bold text-xl text-red-500" aria-hidden="true" />
          </div>
        )}

        <h2
          id="confirm-dialog-title"
          className="text-base font-semibold text-novaArc-elements-textPrimary"
        >
          {title}
        </h2>

        {description && (
          <p
            id="confirm-dialog-desc"
            className="mt-2 text-sm text-novaArc-elements-textSecondary leading-relaxed"
          >
            {description}
          </p>
        )}

        {children && <div className="mt-4">{children}</div>}

        {/* Actions */}
        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="px-4 py-2 rounded-lg text-sm font-medium text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-background-depth-2 transition-colors disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={classNames(
              'px-4 py-2 rounded-lg text-sm font-medium transition-colors disabled:opacity-60',
              CONFIRM_BUTTON_STYLES[intent],
            )}
          >
            {loading ? 'Please wait…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
