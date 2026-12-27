/**
 * Plan tier limits for NovaArc.
 * null = unlimited
 *
 * Public tiers (shown in pricing): free (Starter) · core (Core) · pro (Pro) · enterprise.
 * Legacy tiers kept for backward compatibility with existing subscribers: demo · teams.
 */
export const PLAN_LIMITS = {
  // ── Starter (id: free) — "For exploring what's possible" ──────────────────
  free: {
    aiTokensPerMonth: 1_000_000,
    projects: 1,
    collaborators: 0,
    deploymentsPerMonth: 5,
    customDomains: 0,
    // Legacy compatibility fields used by existing pages/components.
    publishedSites: 1,
    workspaces: 1,
    historyDays: 7,
  },
  // ── Core (id: core) — "For personal projects & simple apps" ──────────────
  core: {
    aiTokensPerMonth: 10_000_000,
    projects: null,
    collaborators: 5,
    deploymentsPerMonth: null,
    customDomains: 1,
    publishedSites: null,
    workspaces: null,
    historyDays: 30,
  },
  // ── Pro (id: pro) — "For commercial and professional builds" ─────────────
  pro: {
    aiTokensPerMonth: 50_000_000,
    projects: null,
    collaborators: 15,
    deploymentsPerMonth: null,
    customDomains: 10,
    publishedSites: null,
    workspaces: null,
    historyDays: 28,
  },
  // ── Enterprise — "For enterprise-grade security & controls" ──────────────
  enterprise: {
    aiTokensPerMonth: null,
    projects: null,
    collaborators: null,
    deploymentsPerMonth: null,
    customDomains: null,
    publishedSites: null,
    workspaces: null,
    historyDays: null,
  },
  // ── Legacy tiers (not shown in pricing; preserved for existing accounts) ──
  demo: {
    aiTokensPerMonth: 100_000,
    projects: 1,
    collaborators: 0,
    deploymentsPerMonth: 3,
    customDomains: 0,
    publishedSites: 3,
    workspaces: 1,
    historyDays: 7,
  },
  teams: {
    aiTokensPerMonth: 50_000_000,
    projects: null,
    collaborators: 15,
    deploymentsPerMonth: null,
    customDomains: 10,
    publishedSites: null,
    workspaces: null,
    historyDays: 28,
  },
} as const;

export type PlanTier = keyof typeof PLAN_LIMITS;
export type PlanLimits = typeof PLAN_LIMITS[PlanTier];

export function getPlanLimits(tier: string): PlanLimits {
  return (PLAN_LIMITS as Record<string, PlanLimits>)[tier] ?? PLAN_LIMITS.free;
}

export function isLimitReached(limit: number | null, used: number): boolean {
  return limit !== null && used >= limit;
}
