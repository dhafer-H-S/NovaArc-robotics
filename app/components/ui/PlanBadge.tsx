/**
 * PlanBadge.tsx — Reusable plan-tier chip.
 *
 * Matches the colour mapping used in AppShell (PLAN_COLORS).
 *
 * Usage:
 *   <PlanBadge tier="pro" />
 *   <PlanBadge tier="enterprise" size="lg" />
 */
import { classNames } from '~/utils/classNames';

type PlanTier = 'free' | 'pro' | 'teams' | 'enterprise' | 'demo' | string;

interface PlanBadgeProps {
  tier: PlanTier;
  /** 'sm' = compact, 'md' = default, 'lg' = larger chip. */
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const TIER_STYLES: Record<string, string> = {
  free:       'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary',
  pro:        'bg-accent/15 text-accent',
  teams:      'bg-purple-500/15 text-purple-400',
  enterprise: 'bg-yellow-500/15 text-yellow-400',
  demo:       'bg-green-500/15 text-green-400',
};

const SIZE_CLASSES: Record<string, string> = {
  sm: 'px-1.5 py-0.5 text-[10px]',
  md: 'px-2 py-0.5 text-xs',
  lg: 'px-3 py-1 text-sm',
};

function tierLabel(tier: PlanTier): string {
  if (!tier) return 'Free';
  return tier.charAt(0).toUpperCase() + tier.slice(1);
}

export function PlanBadge({ tier, size = 'md', className }: PlanBadgeProps) {
  const colourClass = TIER_STYLES[tier] ?? TIER_STYLES.free;
  const sizeClass = SIZE_CLASSES[size];

  return (
    <span
      className={classNames(
        'inline-flex items-center rounded-full font-semibold uppercase tracking-wide',
        colourClass,
        sizeClass,
        className,
      )}
      aria-label={`Plan: ${tierLabel(tier)}`}
    >
      {tierLabel(tier)}
    </span>
  );
}
