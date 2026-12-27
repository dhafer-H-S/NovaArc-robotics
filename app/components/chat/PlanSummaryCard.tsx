/**
 * PlanSummaryCard — inline plan preview shown in Plan mode before building.
 *
 * The assistant emits a <plan_summary> markdown block; the parser routes it to
 * `planSummaryStore` and Chat.client renders this card above the composer. The user
 * approves ("Build now") to start the build, or dismisses to keep refining by typing.
 */
import { Markdown } from './Markdown';

interface Props {
  markdown: string;
  onApprove: () => void;
  onDismiss: () => void;
}

export function PlanSummaryCard({ markdown, onApprove, onDismiss }: Props) {
  return (
    <div className="mx-4 mb-4 overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 px-1 py-2">
        <div className="i-ph:list-checks-bold text-lg text-violet-400 shrink-0" />
        <p className="flex-1 text-sm font-semibold text-novaArc-elements-textPrimary">Here's the plan</p>
        <button
          type="button"
          onClick={onDismiss}
          className="i-ph:x w-4 h-4 text-novaArc-elements-textTertiary hover:text-novaArc-elements-textPrimary transition-colors shrink-0"
          aria-label="Dismiss"
        />
      </div>

      {/* Plan body — rendered in full; the whole conversation scrolls, not this card */}
      <div className="px-1 py-1 text-sm text-novaArc-elements-textPrimary">
        <Markdown>{markdown}</Markdown>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-3 pt-3">
        <button
          type="button"
          onClick={onApprove}
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-accent text-white text-sm font-semibold shadow-sm hover:opacity-90 transition-opacity"
        >
          <div className="i-ph:lightning-bold w-4 h-4" />
          Build now
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="text-xs text-novaArc-elements-textTertiary hover:text-novaArc-elements-textSecondary transition-colors"
        >
          Keep refining
        </button>
      </div>
    </div>
  );
}
