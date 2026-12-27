/**
 * pricing.tsx — Public pricing page (route: /pricing)
 *
 * Spec: 16-pricing.md
 * Public marketing page — no auth required.
 *
 * Sections:
 *  1. MarketingNav
 *  2. Header + billing cycle toggle (monthly / yearly)
 *  3. Plan cards — Free, Pro, Teams, Enterprise
 *  4. FAQ accordion
 *  5. Support info bar
 *  6. Enterprise quote form
 *  7. Footer
 *
 * Data: both billing cycles pre-loaded for instant toggle (no re-fetch on switch).
 * Actions: checkout → redirect to provider URL; quote → POST to API.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs, MetaFunction } from '@remix-run/cloudflare';
import { Form, Link, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { useState } from 'react';
import { MarketingNav } from '~/components/marketing/MarketingNav';
import { classNames } from '~/utils/classNames';

// ── Meta ──────────────────────────────────────────────────────────────────────

export const meta: MetaFunction = () => [
  { title: 'Pricing | NovaArc' },
  { name: 'description', content: 'Simple, transparent pricing for every team. Free to start — upgrade as you grow.' },
  { property: 'og:title', content: 'NovaArc Pricing' },
  { property: 'og:description', content: 'Compare plans, token allocations, and features.' },
];

// ── Types ─────────────────────────────────────────────────────────────────────

interface Plan {
  planId: string;
  name: string;
  tagline?: string;
  price: number | null;
  currency: string;
  billingCycle: 'monthly' | 'yearly';
  tokens: number | null;
  dailyLimit?: number | null;
  badge?: string | null;
  actionLabel: string;
  features: string[];
}

interface Faq {
  id: string;
  question: string;
  answer: string;
}

interface LoaderData {
  monthly: Plan[];
  yearly: Plan[];
  discountNote: string;
  faqs: Faq[];
  supportInfoBar: { text: string; url: string };
}

// ── Fallback data ─────────────────────────────────────────────────────────────

const FALLBACK_MONTHLY: Plan[] = [
  {
    planId: 'free',
    name: 'Starter',
    tagline: "For exploring what's possible",
    price: 0,
    currency: 'USD',
    billingCycle: 'monthly',
    tokens: 1_000_000,
    dailyLimit: null,
    badge: null,
    actionLabel: 'Get started',
    features: [
      'Free daily agent credits',
      'Built-in database for full-stack apps',
      'Create slides, videos & animations',
      'Publish up to 1 project',
      'Private or password-protected deployments',
    ],
  },
  {
    planId: 'core',
    name: 'Core',
    tagline: 'For personal projects & simple apps',
    price: 20,
    currency: 'USD',
    billingCycle: 'monthly',
    tokens: 10_000_000,
    dailyLimit: null,
    badge: 'POPULAR',
    actionLabel: 'Get Core',
    features: [
      'Everything in Starter',
      '$20 of monthly credits',
      'Invite up to 5 collaborators',
      'Work in parallel with up to 2 agents',
      'Publish projects in any region',
      'Unlimited workspaces',
      'Remove "Made with NovaArc" badge',
      'NovaArc AI integrations',
    ],
  },
  {
    planId: 'pro',
    name: 'Pro',
    tagline: 'For commercial and professional builds',
    price: 100,
    currency: 'USD',
    billingCycle: 'monthly',
    tokens: 50_000_000,
    dailyLimit: null,
    badge: null,
    actionLabel: 'Get Pro',
    features: [
      'Everything in Core',
      '$100 of monthly credits',
      'Invite up to 15 collaborators',
      'Invite up to 50 viewers',
      'Work in parallel with up to 10 agents',
      'Access to the most powerful models',
      'Database rollbacks for up to 28 days',
      'Premium support',
    ],
  },
  {
    planId: 'enterprise',
    name: 'Enterprise',
    tagline: 'For enterprise-grade security & controls',
    price: null,
    currency: 'USD',
    billingCycle: 'monthly',
    tokens: null,
    dailyLimit: null,
    badge: null,
    actionLabel: 'Contact sales',
    features: [
      'Everything in Pro',
      'Custom seat limits',
      'SSO / SAML',
      'Advanced privacy controls',
      'Design system support',
      'Data warehouse connections',
      'Dedicated support & single-tenant',
      'Region selection, static IPs & VPC peering',
    ],
  },
];

const FALLBACK_YEARLY: Plan[] = FALLBACK_MONTHLY.map((p) => ({
  ...p,
  billingCycle: 'yearly' as const,
  price: p.price ? Math.round(p.price * 0.9) : p.price,
}));

const FALLBACK_FAQS: Faq[] = [
  {
    id: 'faq_tokens',
    question: 'What are tokens?',
    answer:
      'Tokens are small units of text consumed by AI operations. Every prompt, response, and code generation uses tokens from your monthly allocation.',
  },
  {
    id: 'faq_rollover',
    question: 'Do unused credits roll over?',
    answer:
      'Yes — on Core and Pro plans, any unused monthly credits carry over to the next billing cycle. Starter credits reset daily.',
  },
  {
    id: 'faq_upgrade',
    question: 'Can I change my plan at any time?',
    answer:
      'Absolutely. Upgrades take effect immediately and you are only billed the prorated difference. Downgrades apply at the next billing cycle.',
  },
  {
    id: 'faq_payment',
    question: 'What payment methods do you accept?',
    answer:
      'We accept all major credit and debit cards. Enterprise customers can also pay via invoice and purchase order.',
  },
  {
    id: 'faq_trial',
    question: 'Can I try a paid plan?',
    answer:
      'You can start on Starter for free — no credit card required — and upgrade to Core or Pro the moment you need more. Upgrades apply instantly and are prorated.',
  },
];

const FALLBACK_SUPPORT_INFO = {
  text: 'For additional information, please visit our Help Center.',
  url: 'https://novaarc.app/help',
};

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request }: LoaderFunctionArgs) {
  const base = new URL(request.url).origin;

  const [monthlyRes, yearlyRes, faqsRes] = await Promise.allSettled([
    fetch(`${base}/api/marketing/pricing/plans?billingCycle=monthly&currency=USD`),
    fetch(`${base}/api/marketing/pricing/plans?billingCycle=yearly&currency=USD`),
    fetch(`${base}/api/marketing/pricing/faqs`),
  ]);

  let monthly = FALLBACK_MONTHLY;
  let yearly = FALLBACK_YEARLY;
  let discountNote = 'Save 10% with annual billing';
  let faqs = FALLBACK_FAQS;
  let supportInfoBar = FALLBACK_SUPPORT_INFO;

  if (monthlyRes.status === 'fulfilled' && monthlyRes.value.ok) {
    try {
      const data = await monthlyRes.value.json<{ plans?: Plan[]; discountNote?: string }>();
      if (data.plans?.length) monthly = data.plans;
      if (data.discountNote) discountNote = data.discountNote;
    } catch { /* use fallback */ }
  }

  if (yearlyRes.status === 'fulfilled' && yearlyRes.value.ok) {
    try {
      const data = await yearlyRes.value.json<{ plans?: Plan[] }>();
      if (data.plans?.length) yearly = data.plans;
    } catch { /* use fallback */ }
  }

  if (faqsRes.status === 'fulfilled' && faqsRes.value.ok) {
    try {
      const data = await faqsRes.value.json<{
        items?: Faq[];
        supportInfoBar?: { text: string; url: string };
      }>();
      if (data.items?.length) faqs = data.items;
      if (data.supportInfoBar) supportInfoBar = data.supportInfoBar;
    } catch { /* use fallback */ }
  }

  return json<LoaderData>({ monthly, yearly, discountNote, faqs, supportInfoBar });
}

// ── Action ────────────────────────────────────────────────────────────────────

type ActionData =
  | { intent: 'quote'; success: true }
  | { intent: 'quote'; error: string }
  | { intent: 'checkout'; error: string };

export async function action({ request }: ActionFunctionArgs) {
  const formData = await request.formData();
  const intent = String(formData.get('intent') ?? '');
  const base = new URL(request.url).origin;

  // ── Checkout ──────────────────────────────────────────────────
  if (intent === 'checkout') {
    const planId = String(formData.get('planId') ?? '').trim();
    const billingCycle = String(formData.get('billingCycle') ?? 'monthly').trim();

    if (!planId) {
      return json<ActionData>({ intent: 'checkout', error: 'Invalid plan selection.' }, { status: 400 });
    }

    try {
      const res = await fetch(`${base}/api/marketing/pricing/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId, billingCycle, promoCode: null, origin: '/pricing' }),
      });

      if (!res.ok) {
        return json<ActionData>(
          { intent: 'checkout', error: 'Checkout is temporarily unavailable. Please try again.' },
          { status: 502 },
        );
      }

      const data = await res.json<{ checkoutUrl?: string }>();

      if (!data.checkoutUrl) {
        return json<ActionData>({ intent: 'checkout', error: 'Checkout URL missing.' }, { status: 500 });
      }

      throw redirect(data.checkoutUrl);
    } catch (err) {
      if (err instanceof Response) throw err;
      return json<ActionData>({ intent: 'checkout', error: 'Unable to start checkout. Please try again.' }, { status: 500 });
    }
  }

  // ── Quote ─────────────────────────────────────────────────────
  if (intent === 'quote') {
    const email = String(formData.get('email') ?? '').trim();
    const company = String(formData.get('company') ?? '').trim();
    const teamSize = String(formData.get('teamSize') ?? '').trim();
    const requirements = String(formData.get('requirements') ?? '').trim();

    if (!email || !company) {
      return json<ActionData>({ intent: 'quote', error: 'Email and company are required.' }, { status: 400 });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json<ActionData>({ intent: 'quote', error: 'Please enter a valid email address.' }, { status: 400 });
    }

    try {
      const res = await fetch(`${base}/api/marketing/pricing/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, company, teamSize, requirements, sourcePage: '/pricing' }),
      });

      if (res.status === 429) {
        return json<ActionData>({ intent: 'quote', error: 'Too many requests. Please try again later.' }, { status: 429 });
      }

      if (!res.ok) {
        return json<ActionData>({ intent: 'quote', error: 'Could not submit your request. Please try again.' }, { status: 500 });
      }

      return json<ActionData>({ intent: 'quote', success: true });
    } catch {
      return json<ActionData>({ intent: 'quote', error: 'Unable to send request. Please try again.' }, { status: 500 });
    }
  }

  return json<ActionData>({ intent: 'checkout', error: 'Unknown action.' }, { status: 400 });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatPrice(price: number | null, currency: string): string {
  if (price == null) return 'Custom';
  if (price === 0) return 'Free';
  return `$${price}`;
}

// ── PlanCard ──────────────────────────────────────────────────────────────────

function PlanCard({
  plan,
  isEnterprise,
  onQuoteClick,
}: {
  plan: Plan;
  isEnterprise: boolean;
  onQuoteClick: () => void;
}) {
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const submitting = navigation.state === 'submitting';
  const checkoutError =
    actionData?.intent === 'checkout' && 'error' in actionData ? actionData.error : null;
  const isPopular = plan.badge === 'POPULAR';

  return (
    <div
      className={classNames(
        'flex flex-col rounded-2xl border p-6 relative',
        isPopular
          ? 'border-accent-500 bg-novaArc-elements-background-depth-2'
          : 'border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2',
      )}
    >
      {/* Badge */}
      {plan.badge && (
        <span className="absolute -top-3 left-1/2 -translate-x-1/2 px-3 py-0.5 rounded-full bg-accent-500 text-white text-xs font-bold tracking-wide">
          {plan.badge}
        </span>
      )}

      <div className="mb-4">
        <h3 className="text-lg font-bold text-novaArc-elements-textPrimary">{plan.name}</h3>
        <div className="mt-2 flex items-baseline gap-1.5">
          <span className="text-3xl font-bold text-novaArc-elements-textPrimary">
            {formatPrice(plan.price, plan.currency)}
          </span>
          {plan.price !== null && plan.price > 0 && (
            <span className="text-sm text-novaArc-elements-textTertiary">
              per month{plan.billingCycle === 'yearly' ? ', billed annually' : ''}
            </span>
          )}
        </div>
        {plan.tagline && (
          <p className="text-sm text-novaArc-elements-textSecondary mt-2">{plan.tagline}</p>
        )}
      </div>

      <div className="border-t border-novaArc-elements-borderColor mb-4" />

      <ul className="space-y-2 flex-1 mb-6">
        {plan.features.map((feat) => (
          <li key={feat} className="flex items-start gap-2 text-sm text-novaArc-elements-textSecondary">
            <span className="i-ph:check-bold text-accent-500 flex-shrink-0 mt-0.5" aria-hidden="true" />
            {feat}
          </li>
        ))}
      </ul>

      {checkoutError && navigation.formData?.get('planId') === plan.planId && (
        <p className="text-xs text-red-400 mb-2" role="alert">
          {checkoutError}
        </p>
      )}

      {isEnterprise ? (
        <button
          type="button"
          onClick={onQuoteClick}
          className="w-full py-2.5 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary hover:bg-novaArc-elements-background-depth-3 font-semibold text-sm transition-colors"
        >
          {plan.actionLabel}
        </button>
      ) : plan.planId === 'free' ? (
        <Link
          to="/signup"
          className="block text-center w-full py-2.5 rounded-lg bg-novaArc-elements-button-secondary-background text-novaArc-elements-button-secondary-text hover:bg-novaArc-elements-button-secondary-backgroundHover font-semibold text-sm transition-colors"
        >
          {plan.actionLabel}
        </Link>
      ) : (
        <Form method="post">
          <input type="hidden" name="intent" value="checkout" />
          <input type="hidden" name="planId" value={plan.planId} />
          <input type="hidden" name="billingCycle" value={plan.billingCycle} />
          <button
            type="submit"
            disabled={submitting}
            className={classNames(
              'w-full py-2.5 rounded-lg font-semibold text-sm transition-colors disabled:opacity-60',
              isPopular
                ? 'bg-accent-600 hover:bg-accent-700 text-white'
                : 'bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text hover:bg-novaArc-elements-button-primary-backgroundHover',
            )}
          >
            {submitting && navigation.formData?.get('planId') === plan.planId
              ? 'Starting…'
              : plan.actionLabel}
          </button>
        </Form>
      )}
    </div>
  );
}

// ── FaqItem ───────────────────────────────────────────────────────────────────

function FaqItem({ faq }: { faq: Faq }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="border-b border-novaArc-elements-borderColor">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`faq-answer-${faq.id}`}
        onClick={() => setOpen((prev) => !prev)}
        className="flex items-center justify-between w-full py-4 text-left text-sm font-medium text-novaArc-elements-textPrimary hover:text-accent-500 transition-colors gap-4"
      >
        <span>{faq.question}</span>
        <span
          className={classNames(
            'i-ph:caret-down-bold flex-shrink-0 transition-transform',
            open ? 'rotate-180' : '',
          )}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div id={`faq-answer-${faq.id}`} className="pb-4 text-sm text-novaArc-elements-textSecondary leading-relaxed">
          {faq.answer}
        </div>
      )}
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function PricingPage() {
  const { monthly, yearly, discountNote, faqs, supportInfoBar } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();

  const [cycle, setCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [showQuote, setShowQuote] = useState(false);

  const navigation = useNavigation();
  const quoteSubmitting = navigation.state === 'submitting' && navigation.formData?.get('intent') === 'quote';

  const plans = cycle === 'monthly' ? monthly : yearly;
  const quoteSuccess = actionData?.intent === 'quote' && 'success' in actionData;
  const quoteError = actionData?.intent === 'quote' && 'error' in actionData ? actionData.error : null;

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      {/* ── Header ──────────────────────────────────────────────────── */}
      <section className="pt-32 pb-12 text-center px-6" aria-labelledby="pricing-heading">
        <h1 id="pricing-heading" className="text-4xl sm:text-5xl font-bold mb-4">
          Simple, transparent pricing
        </h1>
        <p className="text-novaArc-elements-textSecondary text-lg max-w-xl mx-auto mb-8">
          Free to start. Upgrade when you're ready. No hidden fees.
        </p>

        {/* Billing cycle toggle */}
        <div className="inline-flex items-center rounded-full border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-1 gap-1" role="group" aria-label="Billing cycle">
          {(['monthly', 'yearly'] as const).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCycle(c)}
              aria-pressed={cycle === c}
              className={classNames(
                'px-4 py-1.5 rounded-full text-sm font-medium transition-colors capitalize',
                cycle === c
                  ? 'bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary shadow-sm'
                  : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary',
              )}
            >
              {c}
            </button>
          ))}
        </div>

        {cycle === 'yearly' && discountNote && (
          <p className="text-xs text-accent-500 font-medium mt-2">{discountNote}</p>
        )}
      </section>

      {/* ── Plan cards ──────────────────────────────────────────────── */}
      <section className="max-w-7xl mx-auto px-6 pb-20" aria-label="Pricing plans">
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {plans.map((plan) => (
            <PlanCard
              key={plan.planId}
              plan={plan}
              isEnterprise={plan.planId === 'enterprise'}
              onQuoteClick={() => {
                setShowQuote(true);
                setTimeout(() => {
                  document.getElementById('quote-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 50);
              }}
            />
          ))}
        </div>
      </section>

      {/* ── FAQ ─────────────────────────────────────────────────────── */}
      <section className="max-w-2xl mx-auto px-6 pb-20" aria-labelledby="faq-heading">
        <h2 id="faq-heading" className="text-2xl font-bold mb-6 text-center">
          Frequently asked questions
        </h2>
        <div role="list">
          {faqs.map((faq) => (
            <FaqItem key={faq.id} faq={faq} />
          ))}
        </div>
      </section>

      {/* ── Support info bar ─────────────────────────────────────────── */}
      <section className="bg-novaArc-elements-background-depth-2 border-y border-novaArc-elements-borderColor py-6 px-6 text-center">
        <p className="text-sm text-novaArc-elements-textSecondary">
          {supportInfoBar.text}{' '}
          <a
            href={supportInfoBar.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent-500 hover:underline font-medium"
          >
            Visit Help Center ↗
          </a>
        </p>
      </section>

      {/* ── Enterprise quote form ────────────────────────────────────── */}
      {showQuote && (
        <section id="quote-form" className="max-w-lg mx-auto px-6 py-16" aria-labelledby="quote-heading">
          <h2 id="quote-heading" className="text-2xl font-bold text-center mb-2">
            Get an enterprise quote
          </h2>
          <p className="text-novaArc-elements-textSecondary text-center text-sm mb-8">
            Tell us about your team and we'll get back to you within one business day.
          </p>

          {quoteSuccess ? (
            <div className="text-center py-8 bg-novaArc-elements-background-depth-2 rounded-2xl border border-novaArc-elements-borderColor">
              <span className="i-ph:check-circle-bold w-12 h-12 text-green-500 mx-auto mb-3 block" aria-hidden="true" />
              <p className="font-semibold text-novaArc-elements-textPrimary">Quote request received!</p>
              <p className="text-sm text-novaArc-elements-textSecondary mt-1">
                Our team will be in touch within one business day.
              </p>
            </div>
          ) : (
            <Form
              method="post"
              className="flex flex-col gap-4 bg-novaArc-elements-background-depth-2 rounded-2xl border border-novaArc-elements-borderColor p-8"
            >
              <input type="hidden" name="intent" value="quote" />

              {quoteError && (
                <div className="rounded-lg bg-red-500/10 border border-red-500/20 p-3 text-sm text-red-400" role="alert">
                  {quoteError}
                </div>
              )}

              <div>
                <label htmlFor="quote-email" className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                  Work email *
                </label>
                <input
                  id="quote-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@company.com"
                  className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm placeholder:text-novaArc-elements-textTertiary focus:outline-none focus:ring-2 focus:ring-accent/50"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="quote-company" className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                    Company *
                  </label>
                  <input
                    id="quote-company"
                    name="company"
                    type="text"
                    required
                    placeholder="Acme Inc"
                    className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm placeholder:text-novaArc-elements-textTertiary focus:outline-none focus:ring-2 focus:ring-accent/50"
                  />
                </div>
                <div>
                  <label htmlFor="quote-teamSize" className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                    Team size
                  </label>
                  <select
                    id="quote-teamSize"
                    name="teamSize"
                    className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm focus:outline-none focus:ring-2 focus:ring-accent/50"
                  >
                    <option value="">Select…</option>
                    <option value="1-50">1–50</option>
                    <option value="51-200">51–200</option>
                    <option value="201-1000">201–1,000</option>
                    <option value="1000+">1,000+</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="quote-requirements" className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
                  Key requirements
                </label>
                <textarea
                  id="quote-requirements"
                  name="requirements"
                  rows={3}
                  placeholder="SSO, audit logs, private deployment…"
                  className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm placeholder:text-novaArc-elements-textTertiary focus:outline-none focus:ring-2 focus:ring-accent/50 resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={quoteSubmitting}
                className="w-full py-2.5 rounded-lg bg-accent-600 hover:bg-accent-700 text-white font-semibold text-sm transition-colors disabled:opacity-60"
              >
                {quoteSubmitting ? 'Submitting…' : 'Request a quote'}
              </button>
            </Form>
          )}
        </section>
      )}

      {/* ── Footer ──────────────────────────────────────────────────── */}
      <footer className="border-t border-novaArc-elements-borderColor py-12 mt-8">
        <div className="max-w-7xl mx-auto px-6 flex flex-wrap items-center justify-between gap-6">
          <div>
            <p className="font-bold text-novaArc-elements-textPrimary">NovaArc</p>
            <p className="text-xs text-novaArc-elements-textTertiary mt-1">
              © {new Date().getFullYear()} NovaArc, Inc.
            </p>
          </div>
          <nav className="flex flex-wrap gap-6" aria-label="Footer navigation">
            {[
              { label: 'Enterprise', to: '/enterprise' },
              { label: 'Careers', to: '/careers' },
              { label: 'Privacy', to: '/privacy' },
              { label: 'Terms', to: '/terms' },
            ].map((link) => (
              <Link
                key={link.label}
                to={link.to}
                className="text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
              >
                {link.label}
              </Link>
            ))}
            <a
              href="https://novaarc.app/help"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
            >
              Support
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
