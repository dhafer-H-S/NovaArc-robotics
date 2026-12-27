/**
 * enterprise.tsx — Enterprise landing page (route: /enterprise)
 *
 * Spec: 15-enterprise-landing.md
 * Public marketing page — no auth required.
 *
 * Sections:
 *  1. MarketingNav (sticky)
 *  2. Hero with inline scheduler form
 *  3. Trust logos
 *  4. Design system section (from CMS)
 *  5. Feature tabs — Security / Support / Deployment
 *  6. Outcome metrics + testimonial
 *  7. Priority support highlights
 *  8. Final CTA form (footer)
 *  9. Footer links
 *
 * API fallbacks: all content sections fall back to static copy if CMS is unavailable.
 * Lead submit: mandatory — POST /api/marketing/leads/enterprise-demo.
 */
import { json } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs, MetaFunction } from '@remix-run/cloudflare';
import { Form, Link, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { useState } from 'react';
import { MarketingNav } from '~/components/marketing/MarketingNav';
import { classNames } from '~/utils/classNames';

// ── Meta ──────────────────────────────────────────────────────────────────────

export const meta: MetaFunction = () => [
  { title: 'Enterprise | NovaArc' },
  { name: 'description', content: 'Enterprise-grade AI development platform. Request a personalised demo with a NovaArc specialist today.' },
  { property: 'og:title', content: 'NovaArc Enterprise' },
  { property: 'og:description', content: 'Security, scale, and 24/7 support for engineering teams.' },
];

// ── Types ─────────────────────────────────────────────────────────────────────

interface Rep {
  repId: string;
  name: string;
}

interface Metric {
  label: string;
  value: string;
}

interface CmsSection {
  id: string;
  title: string;
  body: string;
}

interface Testimonial {
  quote: string;
  author: string;
  role: string;
}

interface LoaderData {
  hero: { title: string; subtitle: string; videoUrl: string };
  sections: CmsSection[];
  testimonials: Testimonial[];
  reps: Rep[];
  metrics: Metric[];
}

// ── Fallback content ──────────────────────────────────────────────────────────

const FALLBACK_HERO = {
  title: 'Prototype to Production',
  subtitle: 'Join leading engineering teams transforming their development workflow with AI.',
  videoUrl: '',
};

const FALLBACK_SECTIONS: CmsSection[] = [
  {
    id: 'design-system',
    title: 'Your design system, production-ready.',
    body: 'Turn your repos, packages, and docs into an agent-ready system that your whole team can build with — without fighting CSS or context-switching between tools.',
  },
];

const FALLBACK_TESTIMONIALS: Testimonial[] = [
  {
    quote: 'NovaArc cut our prototype-to-production cycle in half. Our team ships more with fewer engineers.',
    author: 'Julien Menard',
    role: 'CTO, Meridian Labs',
  },
];

const FALLBACK_METRICS: Metric[] = [
  { label: 'Time to launch', value: '3.5mo' },
  { label: 'Primary architect', value: '1' },
  { label: 'Countries served', value: '50+' },
];

const FALLBACK_REPS: Rep[] = [
  { repId: 'rep_mason', name: 'Mason' },
  { repId: 'rep_joe', name: 'Joe' },
  { repId: 'rep_angelo', name: 'Angelo' },
];

// ── Static content ────────────────────────────────────────────────────────────

const TRUST_LOGOS = [
  'Acme Corp', 'Meridian Labs', 'Zenith IO', 'Arc Systems', 'Veritas Cloud', 'Nova Industries',
];

const FEATURE_TABS = [
  {
    id: 'security',
    label: 'Security',
    icon: 'i-ph:shield-check-bold',
    title: 'Enterprise-grade security',
    points: [
      'SOC 2 Type II certified',
      'SAML / SSO integration',
      'Audit logs and compliance exports',
      'Private cloud and on-premises deployment',
      'Data residency controls',
    ],
  },
  {
    id: 'support',
    label: 'Support',
    icon: 'i-ph:headset-bold',
    title: 'Dedicated support at every step',
    points: [
      'Dedicated customer success manager',
      '24/7 SLA-backed incident response',
      'Private Slack channel with engineering',
      'Quarterly business reviews',
      'Onboarding and migration assistance',
    ],
  },
  {
    id: 'deployment',
    label: 'Deployment',
    icon: 'i-ph:cloud-arrow-up-bold',
    title: 'Flexible deployment options',
    points: [
      'Cloud-hosted managed service',
      'Private cloud (AWS, GCP, Azure)',
      'On-premises for air-gapped environments',
      'Custom domain and white-labelling',
      'CI/CD pipeline integrations',
    ],
  },
];

const SUPPORT_HIGHLIGHTS = [
  {
    icon: 'i-ph:clock-bold',
    title: '2-hour response SLA',
    desc: 'Critical incident response within 2 hours, 24/7.',
  },
  {
    icon: 'i-ph:user-circle-bold',
    title: 'Dedicated CSM',
    desc: 'Your single point of contact for onboarding and beyond.',
  },
  {
    icon: 'i-ph:chat-circle-text-bold',
    title: 'Private Slack channel',
    desc: 'Direct access to our engineering and product teams.',
  },
];

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request }: LoaderFunctionArgs) {
  const base = new URL(request.url).origin;

  const [contentRes, repsRes, metricsRes] = await Promise.allSettled([
    fetch(`${base}/api/marketing/enterprise/content`),
    fetch(`${base}/api/marketing/enterprise/reps`),
    fetch(`${base}/api/marketing/enterprise/metrics`),
  ]);

  let hero = FALLBACK_HERO;
  let sections = FALLBACK_SECTIONS;
  let testimonials = FALLBACK_TESTIMONIALS;
  let reps = FALLBACK_REPS;
  let metrics = FALLBACK_METRICS;

  if (contentRes.status === 'fulfilled' && contentRes.value.ok) {
    try {
      const data = await contentRes.value.json<{
        hero?: typeof FALLBACK_HERO;
        sections?: CmsSection[];
        testimonials?: Testimonial[];
      }>();
      if (data.hero) hero = data.hero;
      if (data.sections?.length) sections = data.sections;
      if (data.testimonials?.length) testimonials = data.testimonials;
    } catch { /* use fallback */ }
  }

  if (repsRes.status === 'fulfilled' && repsRes.value.ok) {
    try {
      const data = await repsRes.value.json<{ items?: Rep[] }>();
      if (data.items?.length) reps = data.items;
    } catch { /* use fallback */ }
  }

  if (metricsRes.status === 'fulfilled' && metricsRes.value.ok) {
    try {
      const data = await metricsRes.value.json<{ items?: Metric[] }>();
      if (data.items?.length) metrics = data.items;
    } catch { /* use fallback */ }
  }

  return json<LoaderData>({ hero, sections, testimonials, reps, metrics });
}

// ── Action ────────────────────────────────────────────────────────────────────

type ActionData =
  | { success: true; formId: string }
  | { error: string; formId: string };

export async function action({ request }: ActionFunctionArgs) {
  const formData = await request.formData();

  // Honeypot: silent discard for bots
  if (formData.get('website')) {
    return json<ActionData>({ success: true, formId: String(formData.get('formId') ?? '') });
  }

  const formId = String(formData.get('formId') ?? '');
  const email = String(formData.get('email') ?? '').trim();
  const repId = String(formData.get('repId') ?? '').trim();
  const company = String(formData.get('company') ?? '').trim();
  const teamSize = String(formData.get('teamSize') ?? '').trim();
  const message = String(formData.get('message') ?? '').trim();

  if (!email || !repId || !company) {
    return json<ActionData>({ error: 'Please fill in all required fields.', formId }, { status: 400 });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json<ActionData>({ error: 'Please enter a valid work email address.', formId }, { status: 400 });
  }

  const base = new URL(request.url).origin;

  try {
    const res = await fetch(`${base}/api/marketing/enterprise/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, repId, company, teamSize, message, sourcePage: '/enterprise' }),
    });

    if (res.status === 429) {
      return json<ActionData>({ error: 'Too many requests. Please try again later.', formId }, { status: 429 });
    }

    if (!res.ok) {
      return json<ActionData>({ error: 'Something went wrong. Please try again shortly.', formId }, { status: 500 });
    }

    return json<ActionData>({ success: true, formId });
  } catch {
    return json<ActionData>({ error: 'Unable to submit your request. Please try again.', formId }, { status: 500 });
  }
}

// ── LeadForm ──────────────────────────────────────────────────────────────────

function LeadForm({ reps, idPrefix }: { reps: Rep[]; idPrefix: string }) {
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const submitting = navigation.state === 'submitting';

  const myActionData = actionData?.formId === idPrefix ? actionData : null;
  const success = myActionData && 'success' in myActionData;
  const error = myActionData && 'error' in myActionData ? myActionData.error : null;

  if (success) {
    return (
      <div className="text-center py-8">
        <span className="i-ph:check-circle-bold w-12 h-12 text-green-500 mx-auto mb-3 block" aria-hidden="true" />
        <p className="text-novaArc-elements-textPrimary font-semibold text-lg">Request received!</p>
        <p className="text-novaArc-elements-textSecondary text-sm mt-1">
          Your selected rep will reach out within one business day.
        </p>
      </div>
    );
  }

  return (
    <Form method="post" className="flex flex-col gap-4">
      {/* Honeypot — hidden from real users, filled by bots */}
      <input type="text" name="website" className="hidden" aria-hidden="true" tabIndex={-1} autoComplete="off" />
      <input type="hidden" name="formId" value={idPrefix} />

      {error && (
        <div className="rounded-lg bg-red-500/10 border border-red-500/20 p-3 text-sm text-red-400" role="alert">
          {error}
        </div>
      )}

      <div>
        <label htmlFor={`${idPrefix}-repId`} className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
          Schedule a 1:1 with *
        </label>
        <select
          id={`${idPrefix}-repId`}
          name="repId"
          required
          className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm focus:outline-none focus:ring-2 focus:ring-accent/50"
        >
          <option value="">Select a rep…</option>
          {reps.map((rep) => (
            <option key={rep.repId} value={rep.repId}>
              {rep.name}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor={`${idPrefix}-email`} className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
          Work email *
        </label>
        <input
          id={`${idPrefix}-email`}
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
          <label htmlFor={`${idPrefix}-company`} className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
            Company *
          </label>
          <input
            id={`${idPrefix}-company`}
            name="company"
            type="text"
            required
            placeholder="Acme Inc"
            className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm placeholder:text-novaArc-elements-textTertiary focus:outline-none focus:ring-2 focus:ring-accent/50"
          />
        </div>
        <div>
          <label htmlFor={`${idPrefix}-teamSize`} className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
            Team size
          </label>
          <select
            id={`${idPrefix}-teamSize`}
            name="teamSize"
            className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm focus:outline-none focus:ring-2 focus:ring-accent/50"
          >
            <option value="">Select…</option>
            <option value="1-10">1–10</option>
            <option value="11-50">11–50</option>
            <option value="51-200">51–200</option>
            <option value="201-1000">201–1,000</option>
            <option value="1000+">1,000+</option>
          </select>
        </div>
      </div>

      <div>
        <label htmlFor={`${idPrefix}-message`} className="block text-xs font-medium text-novaArc-elements-textSecondary mb-1">
          How can we help?
        </label>
        <textarea
          id={`${idPrefix}-message`}
          name="message"
          rows={3}
          placeholder="Tell us about your use case, requirements, or questions…"
          className="w-full px-3 py-2 rounded-lg bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor text-novaArc-elements-textPrimary text-sm placeholder:text-novaArc-elements-textTertiary focus:outline-none focus:ring-2 focus:ring-accent/50 resize-none"
        />
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="w-full py-2.5 rounded-lg bg-accent-600 hover:bg-accent-700 text-white font-semibold text-sm transition-colors disabled:opacity-60"
      >
        {submitting ? 'Submitting…' : 'Request a demo'}
      </button>

      <p className="text-xs text-novaArc-elements-textTertiary text-center">
        By submitting, you agree to our{' '}
        <Link to="/privacy" className="underline hover:text-novaArc-elements-textSecondary">
          Privacy Policy
        </Link>
        .
      </p>
    </Form>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function EnterprisePage() {
  const { hero, sections, testimonials, reps, metrics } = useLoaderData<typeof loader>();
  const [activeTab, setActiveTab] = useState(FEATURE_TABS[0].id);

  const activeTabData = FEATURE_TABS.find((t) => t.id === activeTab) ?? FEATURE_TABS[0];

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav transparent />

      {/* ── Hero ────────────────────────────────────────────────────── */}
      <section
        id="hero"
        className="relative pt-16 min-h-screen flex items-center bg-gradient-to-br from-gray-950 via-gray-900 to-accent-950/30"
        aria-labelledby="hero-heading"
      >
        {hero.videoUrl && (
          <video
            src={hero.videoUrl}
            autoPlay
            muted
            loop
            playsInline
            className="absolute inset-0 w-full h-full object-cover opacity-10"
            aria-hidden="true"
          />
        )}

        <div className="relative z-10 max-w-7xl mx-auto px-6 py-20 w-full">
          <div className="grid lg:grid-cols-2 gap-16 items-center">
            {/* Left: copy */}
            <div>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-accent-400 mb-4">
                <span className="i-ph:buildings-bold" aria-hidden="true" /> Enterprise
              </span>
              <h1 id="hero-heading" className="text-4xl sm:text-5xl lg:text-6xl font-bold leading-tight text-white mb-6">
                {hero.title}
              </h1>
              <p className="text-lg text-gray-400 mb-8 max-w-lg">{hero.subtitle}</p>
              <div className="flex flex-wrap gap-4">
                <a
                  href="#contact"
                  className="px-6 py-3 rounded-lg bg-accent-600 hover:bg-accent-700 text-white font-semibold transition-colors"
                >
                  Request a demo
                </a>
                <Link
                  to="/pricing"
                  className="px-6 py-3 rounded-lg border border-white/20 text-white hover:bg-white/5 font-semibold transition-colors"
                >
                  See pricing
                </Link>
              </div>
            </div>

            {/* Right: inline scheduler form */}
            <div className="bg-novaArc-elements-background-depth-2/80 backdrop-blur border border-white/10 rounded-2xl p-6">
              <h2 className="text-lg font-semibold text-white mb-1">Schedule a 1:1</h2>
              <p className="text-sm text-gray-400 mb-5">Talk with an enterprise specialist today.</p>
              <LeadForm reps={reps} idPrefix="hero" />
            </div>
          </div>
        </div>
      </section>

      {/* ── Trust logos ─────────────────────────────────────────────── */}
      <section
        className="border-y border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 py-10"
        aria-label="Trusted by"
      >
        <div className="max-w-7xl mx-auto px-6">
          <p className="text-xs font-semibold uppercase tracking-widest text-novaArc-elements-textTertiary text-center mb-6">
            Trusted by engineering teams worldwide
          </p>
          <div className="flex flex-wrap items-center justify-center gap-8">
            {TRUST_LOGOS.map((logo) => (
              <span key={logo} className="text-novaArc-elements-textSecondary font-semibold text-sm opacity-60">
                {logo}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ── Design system section ────────────────────────────────────── */}
      {sections[0] && (
        <section id="design-system" className="py-24">
          <div className="max-w-7xl mx-auto px-6 text-center max-w-2xl mx-auto">
            <h2 className="text-3xl font-bold mb-4">{sections[0].title}</h2>
            <p className="text-novaArc-elements-textSecondary text-lg">{sections[0].body}</p>
          </div>
        </section>
      )}

      {/* ── Feature tabs ─────────────────────────────────────────────── */}
      <section id="features" className="py-24 bg-novaArc-elements-background-depth-2" aria-labelledby="features-heading">
        <div className="max-w-7xl mx-auto px-6">
          <h2 id="features-heading" className="text-3xl font-bold text-center mb-12">
            Built for the enterprise
          </h2>

          {/* Tab buttons */}
          <div className="flex justify-center gap-2 mb-10" role="tablist" aria-label="Feature categories">
            {FEATURE_TABS.map((tab) => (
              <button
                key={tab.id}
                role="tab"
                aria-selected={activeTab === tab.id}
                aria-controls={`tabpanel-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={classNames(
                  'flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-medium transition-colors',
                  activeTab === tab.id
                    ? 'bg-accent-600 text-white'
                    : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-background-depth-3',
                )}
              >
                <span className={tab.icon} aria-hidden="true" />
                {tab.label}
              </button>
            ))}
          </div>

          {/* Tab panel */}
          <div
            id={`tabpanel-${activeTabData.id}`}
            role="tabpanel"
            aria-label={activeTabData.label}
            className="max-w-2xl mx-auto bg-novaArc-elements-background-depth-1 rounded-2xl border border-novaArc-elements-borderColor p-8"
          >
            <h3 className="text-xl font-semibold mb-4">{activeTabData.title}</h3>
            <ul className="space-y-3">
              {activeTabData.points.map((point) => (
                <li key={point} className="flex items-center gap-3 text-novaArc-elements-textSecondary">
                  <span className="i-ph:check-bold text-accent-500 flex-shrink-0" aria-hidden="true" />
                  {point}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* ── Metrics + testimonial ────────────────────────────────────── */}
      <section className="py-24" aria-label="Outcomes">
        <div className="max-w-7xl mx-auto px-6">
          {/* Metrics */}
          <div className="grid sm:grid-cols-3 gap-8 mb-20">
            {metrics.map((metric) => (
              <div key={metric.label} className="text-center">
                <p className="text-5xl font-bold text-accent-400 mb-2">{metric.value}</p>
                <p className="text-novaArc-elements-textSecondary text-sm">{metric.label}</p>
              </div>
            ))}
          </div>

          {/* Testimonial */}
          {testimonials[0] && (
            <figure className="max-w-2xl mx-auto text-center">
              <blockquote className="text-xl font-medium text-novaArc-elements-textPrimary mb-6 leading-relaxed">
                "{testimonials[0].quote}"
              </blockquote>
              <figcaption>
                <span className="font-semibold text-novaArc-elements-textPrimary">{testimonials[0].author}</span>
                <span className="text-novaArc-elements-textSecondary"> — {testimonials[0].role}</span>
              </figcaption>
            </figure>
          )}
        </div>
      </section>

      {/* ── Priority support highlights ──────────────────────────────── */}
      <section className="py-24 bg-novaArc-elements-background-depth-2" aria-labelledby="support-heading">
        <div className="max-w-7xl mx-auto px-6 text-center">
          <span className="i-ph:headset-bold text-4xl text-accent-400 mb-4 inline-block" aria-hidden="true" />
          <h2 id="support-heading" className="text-3xl font-bold mb-4">
            Priority support, guaranteed
          </h2>
          <p className="text-novaArc-elements-textSecondary mb-10 max-w-xl mx-auto">
            Every enterprise customer gets a dedicated success manager, SLA-backed incident response, and a direct line
            to our engineering team.
          </p>

          <div className="grid sm:grid-cols-3 gap-6 text-left max-w-3xl mx-auto">
            {SUPPORT_HIGHLIGHTS.map((item) => (
              <div
                key={item.title}
                className="bg-novaArc-elements-background-depth-1 rounded-xl border border-novaArc-elements-borderColor p-5"
              >
                <span className={classNames(item.icon, 'text-2xl text-accent-400 mb-2 inline-block')} aria-hidden="true" />
                <p className="font-semibold mb-1 text-novaArc-elements-textPrimary">{item.title}</p>
                <p className="text-sm text-novaArc-elements-textSecondary">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Final CTA form ──────────────────────────────────────────── */}
      <section id="contact" className="py-24" aria-labelledby="contact-heading">
        <div className="max-w-7xl mx-auto px-6">
          <div className="max-w-lg mx-auto">
            <h2 id="contact-heading" className="text-3xl font-bold text-center mb-2">
              Ready to get started?
            </h2>
            <p className="text-novaArc-elements-textSecondary text-center mb-8">
              Schedule a personalised demo and see how NovaArc can transform your team's workflow.
            </p>
            <div className="bg-novaArc-elements-background-depth-2 rounded-2xl border border-novaArc-elements-borderColor p-8">
              <LeadForm reps={reps} idPrefix="footer" />
            </div>
          </div>
        </div>
      </section>

      {/* ── Footer ──────────────────────────────────────────────────── */}
      <footer className="border-t border-novaArc-elements-borderColor py-12">
        <div className="max-w-7xl mx-auto px-6 flex flex-wrap items-center justify-between gap-6">
          <div>
            <p className="font-bold text-novaArc-elements-textPrimary">NovaArc</p>
            <p className="text-xs text-novaArc-elements-textTertiary mt-1">
              © {new Date().getFullYear()} NovaArc, Inc.
            </p>
          </div>
          <nav className="flex flex-wrap gap-6" aria-label="Footer navigation">
            {[
              { label: 'Pricing', to: '/pricing' },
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
