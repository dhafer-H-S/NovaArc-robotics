/**
 * _app.settings.subscription.tsx — Subscription & Token management (route: /settings/subscription)
 *
 * Spec: 09-settings-subscription-tokens.md
 * Data: D1 subscriptions table (tier, tokens_used, monthly_token_quota) + static plan data.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';
import { getPlanLimits } from '~/lib/planLimits';
import { getMonthlyUsage } from '~/lib/usage';

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const sub = await queryOne<{
    tier: string;
    token_budget: number | null;
  }>(
    env.DB,
    `SELECT tier, token_budget FROM subscriptions WHERE user_id = ?`,
    user.id,
  );

  const tier = sub?.tier ?? user.planTier ?? 'free';
  const limits = getPlanLimits(tier);
  const usage = await getMonthlyUsage(env.DB, user.id);

  const tokenBaseLimit = sub?.token_budget ?? limits.aiTokensPerMonth;
  const monthlyQuota = tokenBaseLimit === null ? null : Math.max(0, tokenBaseLimit + usage.bonus_ai_tokens);
  const tokensUsed = usage.ai_tokens_used;

  const [projectCount, domainCount] = await Promise.all([
    queryOne<{ n: number }>(
      env.DB,
      `SELECT COUNT(*) as n FROM projects WHERE owner_user_id = ? AND status != 'deleted'`,
      user.id,
    ),
    queryOne<{ n: number }>(
      env.DB,
      `SELECT COUNT(*) as n FROM domains WHERE user_id = ?`,
      user.id,
    ),
  ]);

  const usagePct = monthlyQuota === null || monthlyQuota === 0
    ? null
    : Math.min(100, Math.round((tokensUsed / monthlyQuota) * 100));

  return json({
    tier,
    tokensUsed,
    monthlyQuota,
    bonusTokens: usage.bonus_ai_tokens,
    tokensRemaining: monthlyQuota === null ? null : Math.max(0, monthlyQuota - tokensUsed),
    usagePct,
    resources: {
      projects: { used: projectCount?.n ?? 0, limit: limits.projects },
      deployments: { used: usage.deployments_created, limit: limits.deploymentsPerMonth },
      customDomains: { used: domainCount?.n ?? 0, limit: limits.customDomains },
      collaborators: { limit: limits.collaborators },
    },
  });
}

// ── Static plan data ──────────────────────────────────────────────────────────

const PLANS = [
  {
    id: 'free',
    label: 'Starter',
    tagline: "For exploring what's possible",
    price: 0,
    tokens: '1M tokens/mo',
    features: ['Free daily agent credits', 'Built-in database', 'Slides, videos & animations', 'Publish up to 1 project'],
  },
  {
    id: 'core',
    label: 'Core',
    tagline: 'For personal projects & simple apps',
    price: 20,
    tokens: '10M tokens/mo',
    features: ['Everything in Starter', '$20 of monthly credits', 'Up to 5 collaborators', '2 parallel agents', 'Unlimited workspaces'],
    popular: true,
  },
  {
    id: 'pro',
    label: 'Pro',
    tagline: 'For commercial & professional builds',
    price: 100,
    tokens: '50M tokens/mo',
    features: ['Everything in Core', '$100 of monthly credits', 'Up to 15 collaborators', '10 parallel agents', 'Most powerful models'],
  },
  {
    id: 'enterprise',
    label: 'Enterprise',
    tagline: 'For enterprise-grade security',
    price: null as number | null,
    tokens: 'Custom allocation',
    features: ['Everything in Pro', 'SSO / SAML', 'Single-tenant environments', 'Dedicated support'],
  },
];

const TIER_COLORS: Record<string, string> = {
  free:       'text-novaArc-elements-textSecondary',
  core:       'text-accent',
  pro:        'text-accent',
  teams:      'text-purple-400',
  enterprise: 'text-yellow-400',
  demo:       'text-purple-400',
};

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(n);
}

function formatLimit(limit: number | null): string {
  return limit === null ? 'Unlimited' : String(limit);
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function SubscriptionPage() {
  const { tier, tokensUsed, monthlyQuota, bonusTokens, tokensRemaining, usagePct, resources } = useLoaderData<typeof loader>();

  const barColor =
    usagePct !== null && usagePct >= 100 ? 'bg-red-500' : usagePct !== null && usagePct >= 80 ? 'bg-yellow-500' : 'bg-accent';

  return (
    <div className="max-w-3xl mx-auto px-6 py-8">
      <div className="mb-6">
        <h1 className="text-xl font-bold text-novaArc-elements-textPrimary">Subscription & Tokens</h1>
        <p className="text-sm text-novaArc-elements-textSecondary mt-1">
          Manage your plan, token usage, and billing.
        </p>
      </div>

      {/* ── Token usage card ───────────────────────────────────── */}
      <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5 mb-6">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary">Token usage</h2>
          <span className={classNames('text-xs font-semibold capitalize', TIER_COLORS[tier] ?? '')}>
            {tier} plan
          </span>
        </div>

        {/* Usage bar */}
        <div className="h-2 rounded-full bg-novaArc-elements-background-depth-3 overflow-hidden mb-2">
          <div
            className={classNames('h-full rounded-full transition-all', barColor)}
            style={{ width: `${usagePct ?? 0}%` }}
          />
        </div>

        <div className="flex items-center justify-between text-xs text-novaArc-elements-textSecondary">
          <span>{formatTokens(tokensUsed)} used</span>
          {monthlyQuota === null ? (
            <span>Unlimited monthly tokens</span>
          ) : (
            <span>{formatTokens(tokensRemaining ?? 0)} remaining of {formatTokens(monthlyQuota)}</span>
          )}
        </div>

        {bonusTokens > 0 && (
          <p className="mt-2 text-xs text-novaArc-elements-textSecondary">
            Includes {formatTokens(bonusTokens)} bonus tokens granted by admin.
          </p>
        )}

        {usagePct !== null && usagePct >= 80 && usagePct < 100 && (
          <p className="mt-2 text-xs text-yellow-400">
            You have used {usagePct}% of your monthly token budget.
          </p>
        )}

        {usagePct !== null && usagePct >= 100 && (
          <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3">
            <p className="text-xs text-red-400">
              Monthly token limit reached. Upgrade to continue AI generation immediately.
            </p>
            <Link to="/settings/billing" className="mt-2 inline-block text-xs font-semibold text-red-300 underline">
              Upgrade plan
            </Link>
          </div>
        )}
      </div>

      {/* ── Limits overview ─────────────────────────────────── */}
      <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5 mb-6">
        <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary mb-3">Usage limits</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-novaArc-elements-borderColor p-3">
            <p className="text-novaArc-elements-textSecondary">Projects</p>
            <p className="mt-1 text-novaArc-elements-textPrimary">
              {resources.projects.used} / {formatLimit(resources.projects.limit)}
            </p>
          </div>
          <div className="rounded-lg border border-novaArc-elements-borderColor p-3">
            <p className="text-novaArc-elements-textSecondary">Deployments this month</p>
            <p className="mt-1 text-novaArc-elements-textPrimary">
              {resources.deployments.used} / {formatLimit(resources.deployments.limit)}
            </p>
          </div>
          <div className="rounded-lg border border-novaArc-elements-borderColor p-3">
            <p className="text-novaArc-elements-textSecondary">Custom domains</p>
            <p className="mt-1 text-novaArc-elements-textPrimary">
              {resources.customDomains.used} / {formatLimit(resources.customDomains.limit)}
            </p>
          </div>
        </div>
      </div>

      {/* ── Plan cards ─────────────────────────────────────────── */}
      <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary mb-3">Plans</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {PLANS.map((plan) => {
          const isCurrent = plan.id === tier;
          return (
            <div
              key={plan.id}
              className={classNames(
                'relative rounded-xl border p-4 flex flex-col gap-3 transition-colors',
                isCurrent
                  ? 'border-accent/50 bg-accent/5'
                  : plan.popular
                  ? 'border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 ring-1 ring-accent/20'
                  : 'border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2',
              )}
            >
              {plan.popular && !isCurrent && (
                <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-accent text-white">
                  Popular
                </span>
              )}
              {isCurrent && (
                <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-accent text-white">
                  Current
                </span>
              )}

              <div>
                <p className="text-sm font-bold text-novaArc-elements-textPrimary">{plan.label}</p>
                <p className="text-xl font-bold text-novaArc-elements-textPrimary mt-0.5">
                  {plan.price == null ? 'Custom' : plan.price === 0 ? 'Free' : `$${plan.price}`}
                  {plan.price != null && plan.price > 0 && <span className="text-xs font-normal text-novaArc-elements-textSecondary">/mo</span>}
                </p>
                <p className="text-xs text-novaArc-elements-textSecondary mt-1">{plan.tagline}</p>
              </div>

              <ul className="flex flex-col gap-1.5 flex-1">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-center gap-1.5 text-xs text-novaArc-elements-textSecondary">
                    <div className="i-ph:check-circle-bold w-3.5 h-3.5 text-green-400 flex-shrink-0" />
                    {f}
                  </li>
                ))}
              </ul>

              {!isCurrent && (
                plan.id === 'enterprise' ? (
                  <span className="mt-auto block text-center text-xs font-medium px-3 py-2 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textTertiary opacity-50 cursor-not-allowed select-none">
                    Contact sales
                  </span>
                ) : (
                  <span className="mt-auto block text-center text-xs font-medium px-3 py-2 rounded-lg bg-accent/50 text-white opacity-50 cursor-not-allowed select-none">
                    {(PLANS.findIndex((p) => p.id === tier) ?? 0) < PLANS.findIndex((p) => p.id === plan.id)
                      ? 'Upgrade'
                      : 'Downgrade'}
                  </span>
                )
              )}
            </div>
          );
        })}
      </div>

      {/* ── Billing actions ────────────────────────────────────── */}
      <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5">
        <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary mb-4">Billing</h2>
        <div className="flex flex-wrap gap-3">
          <span className="flex items-center gap-1.5 text-sm text-novaArc-elements-textTertiary opacity-50 cursor-not-allowed select-none">
            <div className="i-ph:credit-card-bold w-4 h-4" />
            Manage payment methods
          </span>
          <span className="flex items-center gap-1.5 text-sm text-novaArc-elements-textTertiary opacity-50 cursor-not-allowed select-none">
            <div className="i-ph:receipt-bold w-4 h-4" />
            View invoices
          </span>
        </div>
      </div>
    </div>
  );
}
