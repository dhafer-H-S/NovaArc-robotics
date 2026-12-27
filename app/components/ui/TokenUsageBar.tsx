/**
 * TokenUsageBar.tsx — Progress bar visualising token consumption.
 *
 * Colour states:
 *  < 70 %  → default accent (blue)
 *  70–89 % → warning (orange)
 *  ≥ 90 %  → danger (red)
 *
 * Usage:
 *   <TokenUsageBar used={tokensUsed} quota={monthlyQuota} />
 */
import { classNames } from '~/utils/classNames';

interface TokenUsageBarProps {
  /** Tokens consumed this billing period. */
  used: number;
  /** Total monthly quota. */
  quota: number;
  /** Optional extra class on the outer wrapper. */
  className?: string;
  /** Show the legend (used / quota text). Defaults to true. */
  showLegend?: boolean;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
}

export function TokenUsageBar({
  used,
  quota,
  className,
  showLegend = true,
}: TokenUsageBarProps) {
  const pct = quota > 0 ? Math.min(100, Math.round((used / quota) * 100)) : 0;
  const remaining = Math.max(0, quota - used);

  const barColor =
    pct >= 90
      ? 'bg-red-500'
      : pct >= 70
        ? 'bg-orange-400'
        : 'bg-accent-500';

  const textColor =
    pct >= 90
      ? 'text-red-400'
      : pct >= 70
        ? 'text-orange-400'
        : 'text-novaArc-elements-textSecondary';

  return (
    <div className={classNames('w-full', className)}>
      {/* Track */}
      <div
        className="relative h-2 w-full rounded-full bg-novaArc-elements-background-depth-3 overflow-hidden"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Token usage: ${pct}%`}
      >
        <div
          className={classNames('h-full rounded-full transition-all duration-500', barColor)}
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* Legend */}
      {showLegend && (
        <div className="flex items-center justify-between mt-1.5">
          <span className={classNames('text-xs', textColor)}>
            {formatTokens(used)} used
          </span>
          <span className="text-xs text-novaArc-elements-textTertiary">
            {formatTokens(remaining)} remaining · {formatTokens(quota)} total
          </span>
        </div>
      )}
    </div>
  );
}
