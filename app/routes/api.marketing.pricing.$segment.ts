/**
 * GET  /api/marketing/pricing/plans    — plan catalog
 * GET  /api/marketing/pricing/faqs     — FAQ content
 * POST /api/marketing/pricing/checkout — capture pricing intent / checkout
 * POST /api/marketing/pricing/quote    — request a pricing quote
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, errorResponse, newId, stringifyJson } from '~/lib/db/client';
import { rateLimit, getClientIp } from '~/lib/middleware/rateLimit';

// Yearly price is the per-month figure when billed annually (Save 10%).
const PLANS = [
  {
    id: 'free',
    name: 'Starter',
    tagline: "For exploring what's possible",
    priceMonthly: 0,
    priceYearly: 0,
    currency: 'USD',
    monthlyTokens: 1_000_000,
    features: [
      'Free daily agent credits',
      'Built-in database for full-stack apps',
      'Create slides, videos & animations',
      'Publish up to 1 project',
      'Private or password-protected deployments',
    ],
    cta: 'Get started',
    highlighted: false,
  },
  {
    id: 'core',
    name: 'Core',
    tagline: 'For personal projects & simple apps',
    priceMonthly: 20,
    priceYearly: 18,
    currency: 'USD',
    monthlyTokens: 10_000_000,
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
    cta: 'Get Core',
    highlighted: true,
  },
  {
    id: 'pro',
    name: 'Pro',
    tagline: 'For commercial and professional builds',
    priceMonthly: 100,
    priceYearly: 90,
    currency: 'USD',
    monthlyTokens: 50_000_000,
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
    cta: 'Get Pro',
    highlighted: false,
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    tagline: 'For enterprise-grade security & controls',
    priceMonthly: null,
    priceYearly: null,
    currency: 'USD',
    monthlyTokens: null,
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
    cta: 'Contact sales',
    highlighted: false,
  },
];

const FAQS = [
  { id: 'faq1', q: 'What counts as a token?', a: 'Tokens are the basic unit of AI computation. Each input and output character (roughly 4 chars = 1 token) counts.' },
  { id: 'faq2', q: 'Do unused tokens roll over?', a: 'Yes — on Pro and Teams plans, up to 50% of unused monthly tokens roll over to the next month.' },
  { id: 'faq3', q: 'Can I upgrade or downgrade anytime?', a: 'Upgrades take effect immediately. Downgrades take effect at your next billing cycle.' },
  { id: 'faq4', q: 'Is there a free trial?', a: 'Yes. All new accounts start on the Free plan. No credit card required.' },
  { id: 'faq5', q: 'What payment methods do you accept?', a: 'Visa, MasterCard, American Express, and major international cards via Stripe.' },
  { id: 'faq6', q: 'Do you offer discounts for annual billing?', a: 'Yes — annual billing saves 10% on the Core and Pro plans versus paying monthly.' },
];

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const segment = url.pathname.split('/').pop();

  if (segment === 'plans') {
    const billingCycle = (url.searchParams.get('billingCycle') ?? 'monthly') as 'monthly' | 'yearly';
    const plans = PLANS.map((p) => ({
      planId: p.id,
      name: p.name,
      tagline: p.tagline,
      price: billingCycle === 'yearly' ? p.priceYearly : p.priceMonthly,
      currency: p.currency,
      billingCycle,
      tokens: p.monthlyTokens,
      dailyLimit: null,
      badge: p.highlighted ? 'POPULAR' : null,
      actionLabel: p.cta,
      features: p.features,
    }));
    return new Response(JSON.stringify({ plans, discountNote: 'Save 10% with annual billing' }), {
      status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
    });
  }
  if (segment === 'faqs') {
    const items = FAQS.map((f) => ({ id: f.id, question: f.q, answer: f.a }));
    return new Response(JSON.stringify({ items }), {
      status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
    });
  }

  return new Response(JSON.stringify({ error: { code: 'not_found' } }), {
    status: 404, headers: { 'Content-Type': 'application/json' },
  });
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  try {
    await rateLimit(env.SESSIONS, 'pricing_lead', ip, { max: 5, windowSecs: 60 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const url = new URL(request.url);
  const segment = url.pathname.split('/').pop();

  const body = await request
    .json<{ email: string; planId?: string; billingCycle?: string; company?: string; message?: string }>()
    .catch(() => null);

  if (!body?.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
    return errorResponse('validation_error', 'A valid email is required', 400, requestId);
  }

  const leadId = newId('ml');

  if (segment === 'checkout') {
    await execute(
      env.DB,
      `INSERT INTO marketing_leads (id, type, email, payload_json, source_page, status, created_at)
       VALUES (?, 'pricing_quote', ?, ?, '/pricing', 'new', datetime('now'))`,
      leadId, body.email.toLowerCase(),
      stringifyJson({ planId: body.planId, billingCycle: body.billingCycle }),
    );

    const checkoutUrl = `https://billing.novaarc.dev/checkout/new?plan=${body.planId ?? 'pro'}&email=${encodeURIComponent(body.email)}`;
    return new Response(JSON.stringify({ checkoutUrl, leadId }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }

  if (segment === 'quote') {
    await execute(
      env.DB,
      `INSERT INTO marketing_leads (id, type, email, payload_json, source_page, status, created_at)
       VALUES (?, 'pricing_quote', ?, ?, '/pricing', 'new', datetime('now'))`,
      leadId, body.email.toLowerCase(),
      stringifyJson({ company: body.company, message: body.message }),
    );
    return new Response(JSON.stringify({ submitted: true, leadId }), {
      status: 201, headers: { 'Content-Type': 'application/json' },
    });
  }

  return errorResponse('not_found', 'Unknown endpoint', 404, requestId);
}
