/**
 * _app.help.tsx — Help Center Hub (route: /help)
 *
 * Spec: 07-help-center-hub.md
 * Phase 1: fully static — no API calls required.
 * Sections: Getting started, Projects, Account & Billing, Connectors, Troubleshooting.
 * Paid users see a highlighted support contact section.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';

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

  const sub = await queryOne<{ tier: string }>(
    env.DB,
    `SELECT tier FROM subscriptions WHERE user_id = ?`,
    user.id,
  );

  const tier = sub?.tier ?? 'free';
  const isPaid = ['pro', 'teams', 'enterprise'].includes(tier);

  return json({ isPaid, tier, userName: user.displayName });
}

// ── Static help content ───────────────────────────────────────────────────────

interface HelpLink {
  label: string;
  url: string;
  description?: string;
}

interface HelpSection {
  id: string;
  title: string;
  icon: string;
  iconColor: string;
  links: HelpLink[];
}

const HELP_SECTIONS: HelpSection[] = [
  {
    id: 'getting-started',
    title: 'Getting started',
    icon: 'i-ph:rocket-launch-bold',
    iconColor: 'text-accent',
    links: [
      { label: 'What is NovaArc?', url: '/help/getting-started', description: 'Overview of the platform and its AI-powered workspace.' },
      { label: 'Your first project', url: '/help/first-project', description: 'Create, build, and deploy your first project.' },
      { label: 'Understand the editor', url: '/help/editor', description: 'Code editor, file tree, and terminal basics.' },
      { label: 'Keyboard shortcuts', url: '/help/shortcuts', description: 'Speed up your workflow with shortcuts.' },
    ],
  },
  {
    id: 'projects',
    title: 'Projects',
    icon: 'i-ph:folders-bold',
    iconColor: 'text-purple-400',
    links: [
      { label: 'Import from GitHub', url: '/settings/applications', description: 'Connect GitHub and clone any public or private repo.' },
      { label: 'Share and collaborate', url: '/help/projects', description: 'Invite team members and set roles.' },
      { label: 'Export & download', url: '/help/projects', description: 'Download your project source as a ZIP.' },
      { label: 'Project templates', url: '/help/first-project', description: 'Start fast with pre-configured stacks.' },
    ],
  },
  {
    id: 'account-billing',
    title: 'Account & billing',
    icon: 'i-ph:credit-card-bold',
    iconColor: 'text-green-400',
    links: [
      { label: 'Understand tokens', url: '/help/tokens', description: 'How tokens work and when they refill.' },
      { label: 'Plans and pricing', url: '/pricing', description: 'Compare plan features and upgrade.' },
      { label: 'Manage subscription', url: '/settings/subscription', description: 'Change or cancel your plan.' },
      { label: 'Payment methods & invoices', url: '/settings/subscription', description: 'Update card details and download invoices.' },
    ],
  },
  {
    id: 'connectors',
    title: 'Connectors (MCP)',
    icon: 'i-ph:plugs-connected-bold',
    iconColor: 'text-purple-400',
    links: [
      { label: 'What are connectors?', url: '/help/connectors', description: 'Connect external tools to your AI workspace.' },
      { label: 'Connect GitHub', url: '/settings/applications', description: 'Repos, PRs, and code search via MCP.' },
      { label: 'Connect Notion', url: '/settings/connectors', description: 'Access pages and databases.' },
      { label: 'Add a custom connector', url: '/settings/connectors', description: 'Register any MCP-compatible server.' },
    ],
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    icon: 'i-ph:wrench-bold',
    iconColor: 'text-yellow-400',
    links: [
      { label: 'Common issues', url: '/help/troubleshooting', description: 'Common build failure causes and fixes.' },
      { label: 'Preview not loading', url: '/help/troubleshooting', description: 'Diagnose blank or broken preview panels.' },
      { label: 'Token limit reached', url: '/help/tokens', description: 'What happens when tokens run out.' },
      { label: 'Connector not connecting', url: '/help/troubleshooting', description: 'Debug MCP connection issues.' },
    ],
  },
];

const QUICK_LINKS: HelpLink[] = [
  { label: 'Getting started guide', url: '/help/getting-started', description: 'Start here if you are new to NovaArc.' },
  { label: 'Keyboard shortcuts', url: '/help/shortcuts', description: 'Speed up your workflow.' },
  { label: 'How tokens work', url: '/help/tokens', description: 'Understand your monthly token quota.' },
  { label: 'Report a bug', url: 'mailto:support@novaarc.app', description: 'Email the engineering team directly.' },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

function ExternalLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  const isExternal = href.startsWith('http');
  if (isExternal) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
      >
        {children}
      </a>
    );
  }
  // Internal links — use regular anchor (Remix Link would also work)
  return <a href={href} className={className}>{children}</a>;
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function HelpPage() {
  const { isPaid, tier, userName } = useLoaderData<typeof loader>();
  const firstName = userName.split(' ')[0];

  return (
    <div className="max-w-4xl mx-auto px-6 py-8">
      {/* ── Header ────────────────────────────────────────────────── */}
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-novaArc-elements-textPrimary">Help Center</h1>
        <p className="text-sm text-novaArc-elements-textSecondary mt-1">
          Hi {firstName} — find answers, docs, and support below.
        </p>
      </div>

      {/* ── Paid support CTA ──────────────────────────────────────── */}
      {isPaid && (
        <div className="mb-8 rounded-xl border border-accent/30 bg-accent/5 px-5 py-4 flex items-start gap-4">
          <div className="i-ph:headset-bold w-6 h-6 text-accent flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="text-sm font-semibold text-novaArc-elements-textPrimary">
              Priority support — {tier} plan
            </p>
            <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">
              As a paid subscriber you get faster response times via our support portal.
            </p>
          </div>
          <ExternalLink
            href="mailto:support@novaarc.app"
            className="flex-shrink-0 text-xs font-medium px-3 py-1.5 rounded-lg bg-accent text-white hover:bg-accent/90 transition-colors"
          >
            Contact support ↗
          </ExternalLink>
        </div>
      )}

      {/* ── Quick links bar ────────────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-8">
        {QUICK_LINKS.map((link) => (
          <ExternalLink
            key={link.url}
            href={link.url}
            className="group flex flex-col gap-1.5 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-4 py-3 hover:border-accent/40 hover:bg-accent/5 transition-colors"
          >
            <p className="text-sm font-medium text-novaArc-elements-textPrimary group-hover:text-accent transition-colors">
              {link.label}
            </p>
            {link.description && (
              <p className="text-xs text-novaArc-elements-textSecondary leading-snug">{link.description}</p>
            )}
          </ExternalLink>
        ))}
      </div>

      {/* ── Help sections ──────────────────────────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {HELP_SECTIONS.map((section) => (
          <div
            key={section.id}
            className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5 flex flex-col gap-4"
          >
            {/* Section header */}
            <div className="flex items-center gap-2.5">
              <div className={classNames(section.icon, 'w-5 h-5 flex-shrink-0', section.iconColor)} />
              <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary">{section.title}</h2>
            </div>

            {/* Links */}
            <ul className="flex flex-col gap-0 divide-y divide-novaArc-elements-borderColor">
              {section.links.map((link) => (
                <li key={link.url}>
                  <ExternalLink
                    href={link.url}
                    className="group flex items-start justify-between gap-2 py-2.5 hover:text-accent transition-colors"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-novaArc-elements-textPrimary group-hover:text-accent transition-colors">
                        {link.label}
                      </p>
                      {link.description && (
                        <p className="text-xs text-novaArc-elements-textSecondary mt-0.5 leading-snug">
                          {link.description}
                        </p>
                      )}
                    </div>
                    <div className="i-ph:arrow-right-bold w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-novaArc-elements-textSecondary group-hover:text-accent transition-colors" />
                  </ExternalLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {/* ── Footer ────────────────────────────────────────────────── */}
      <div className="mt-10 pt-6 border-t border-novaArc-elements-borderColor flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-novaArc-elements-textSecondary">
        <p>
          Can't find what you're looking for?{' '}
          <ExternalLink
            href="mailto:support@novaarc.app"
            className="text-accent hover:underline"
          >
            Email our support team ↗
          </ExternalLink>
        </p>
        {!isPaid && (
          <a href="/settings/subscription" className="text-accent hover:underline">
            Upgrade for priority support →
          </a>
        )}
      </div>
    </div>
  );
}
