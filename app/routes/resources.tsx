/**
 * resources.tsx — Public resources page (route: /resources)
 *
 * Sections:
 *  1. MarketingNav
 *  2. Hero
 *  3. Quick links (Docs / Blog / Tutorials / Templates)
 *  4. Documentation highlights
 *  5. Blog / articles
 *  6. Video tutorials
 *  7. Starter templates
 *  8. Footer CTA
 */
import type { MetaFunction } from '@remix-run/cloudflare';
import { Link } from '@remix-run/react';
import { useState } from 'react';
import { MarketingNav } from '~/components/marketing/MarketingNav';

export const meta: MetaFunction = () => [
  { title: 'Resources | NovaArc' },
  { name: 'description', content: 'Documentation, tutorials, blog posts, and starter templates to help you build faster with NovaArc.' },
  { property: 'og:title', content: 'NovaArc Resources' },
  { property: 'og:description', content: 'Everything you need to build faster.' },
];

// ── Data ──────────────────────────────────────────────────────────────────────

type Tab = 'docs' | 'blog' | 'tutorials' | 'templates';

const DOC_SECTIONS = [
  {
    icon: '🚀',
    title: 'Quick Start',
    desc: 'Get from zero to deployed app in 5 minutes. No prior knowledge required.',
    href: '/help',
    tag: 'Beginner',
  },
  {
    icon: '🗄️',
    title: 'Database & Storage',
    desc: 'Work with D1 SQLite, R2 object storage, and KV in your projects.',
    href: '/help',
    tag: 'Intermediate',
  },
  {
    icon: '🔐',
    title: 'Authentication',
    desc: 'Add login, OAuth, and session management with a single prompt.',
    href: '/help',
    tag: 'Intermediate',
  },
  {
    icon: '🌐',
    title: 'Custom Domains & Hosting',
    desc: 'Deploy to production with analytics, SSL, and your own domain.',
    href: '/help',
    tag: 'Intermediate',
  },
  {
    icon: '🛡️',
    title: 'Enterprise & Security',
    desc: 'SSO, audit logs, RBAC, and compliance for production teams.',
    href: '/enterprise',
    tag: 'Enterprise',
  },
  {
    icon: '🔗',
    title: 'API Reference',
    desc: 'Full REST API reference for automating NovaArc programmatically.',
    href: '/help',
    tag: 'Developer',
  },
];

const BLOG_POSTS = [
  {
    date: 'May 28, 2026',
    title: 'How we reduced AI errors by 98% with automated test loops',
    excerpt: 'A deep dive into how NovaArc automatically tests, refactors, and iterates on AI-generated code before you ever see it.',
    tag: 'Engineering',
    readTime: '8 min',
  },
  {
    date: 'May 15, 2026',
    title: 'Building a SaaS in one weekend: a practical guide',
    excerpt: 'From idea to paying customers in 48 hours. Here is exactly what we built, the prompts we used, and the mistakes we made.',
    tag: 'Guide',
    readTime: '12 min',
  },
  {
    date: 'May 5, 2026',
    title: 'Why we chose D1 SQLite over Postgres for NovaArc projects',
    excerpt: 'The trade-offs, benchmarks, and developer experience wins behind our storage decision.',
    tag: 'Infrastructure',
    readTime: '6 min',
  },
  {
    date: 'Apr 24, 2026',
    title: 'NovaArc for agencies: multiplying your output without headcount',
    excerpt: 'How four agencies are using NovaArc to deliver three times as many projects without hiring anyone new.',
    tag: 'Case Study',
    readTime: '10 min',
  },
  {
    date: 'Apr 10, 2026',
    title: 'Introducing multi-model routing: the right AI for every task',
    excerpt: 'We built an intelligent routing layer that selects the best model based on task complexity, cost, and latency.',
    tag: 'Product',
    readTime: '5 min',
  },
  {
    date: 'Mar 27, 2026',
    title: 'Designing for non-designers: how AI fills the gap',
    excerpt: 'NovaArc now understands design intent. Here is what that means for builders with no design background.',
    tag: 'Design',
    readTime: '7 min',
  },
];

const TUTORIALS = [
  {
    thumb: '🎬',
    title: 'Build a full SaaS in 60 minutes',
    desc: 'Complete walkthrough: auth, database, payments, and deployment.',
    duration: '58 min',
    level: 'Beginner',
  },
  {
    thumb: '🎬',
    title: 'Import your Figma design and make it real',
    desc: 'Connect Figma and watch NovaArc turn designs into working code.',
    duration: '22 min',
    level: 'Beginner',
  },
  {
    thumb: '🎬',
    title: 'Connect a GitHub repo and auto-deploy on push',
    desc: 'CI/CD in minutes. Automatic builds and edge deployments.',
    duration: '15 min',
    level: 'Intermediate',
  },
  {
    thumb: '🎬',
    title: 'Multi-tenant SaaS architecture with NovaArc',
    desc: 'Build workspace isolation, role-based access, and team billing.',
    duration: '45 min',
    level: 'Advanced',
  },
];

const TEMPLATES = [
  {
    icon: '📊',
    name: 'SaaS Starter',
    desc: 'Auth, billing, workspace management, and admin dashboard — all wired up.',
    stack: 'Remix · D1 · Stripe',
    badge: 'Popular',
  },
  {
    icon: '🛍️',
    name: 'E-commerce Store',
    desc: 'Product listings, cart, checkout, and order management with Stripe.',
    stack: 'Remix · D1 · Stripe',
    badge: 'New',
  },
  {
    icon: '📰',
    name: 'Blog & CMS',
    desc: 'Content-managed blog with SEO, RSS, and an admin editor.',
    stack: 'Remix · D1',
    badge: null,
  },
  {
    icon: '📋',
    name: 'Project Management',
    desc: 'Task boards, team assignments, time tracking, and notifications.',
    stack: 'Remix · D1 · WebSockets',
    badge: null,
  },
  {
    icon: '📅',
    name: 'Booking & Scheduling',
    desc: 'Calendar, availability management, email confirmations, and payments.',
    stack: 'Remix · D1 · Stripe',
    badge: null,
  },
  {
    icon: '🤖',
    name: 'AI Chat App',
    desc: 'Multi-model chat interface with history, export, and custom system prompts.',
    stack: 'Remix · Workers AI',
    badge: 'Hot',
  },
];

// ── Page ──────────────────────────────────────────────────────────────────────

export default function ResourcesPage() {
  const [activeTab, setActiveTab] = useState<Tab>('docs');

  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'docs', label: 'Documentation', icon: '📖' },
    { id: 'blog', label: 'Blog', icon: '✍️' },
    { id: 'tutorials', label: 'Tutorials', icon: '🎬' },
    { id: 'templates', label: 'Templates', icon: '🧩' },
  ];

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      {/* ── Hero ─────────────────────────────────────────────────── */}
      <section
        id="hero"
        className="pt-32 pb-16 text-center px-6 bg-gradient-to-b from-novaArc-elements-background-depth-2 to-novaArc-elements-background-depth-1"
      >
        <div className="max-w-3xl mx-auto">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-accent-500 mb-4">
            <span>📚</span> Resources
          </span>
          <h1 className="text-4xl sm:text-5xl font-bold leading-tight mb-5">
            Everything you need to{' '}
            <span
              style={{
                background: 'linear-gradient(90deg, #A855F7 0%, #E0AAFF 100%)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
                backgroundClip: 'text',
              }}
            >
              ship faster
            </span>
          </h1>
          <p className="text-novaArc-elements-textSecondary text-lg max-w-xl mx-auto">
            Docs, tutorials, blog posts, and ready-to-deploy templates. Learn at your own pace
            and start building immediately.
          </p>
        </div>
      </section>

      {/* ── Tab nav ──────────────────────────────────────────────── */}
      <div className="sticky top-16 z-20 border-b border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1">
        <div className="max-w-5xl mx-auto px-6">
          <div className="flex gap-1 overflow-x-auto py-3">
            {tabs.map(({ id, label, icon }) => (
              <button
                key={id}
                type="button"
                id={id}
                onClick={() => setActiveTab(id)}
                className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors"
                style={
                  activeTab === id
                    ? { background: '#7C3AED', color: '#fff' }
                    : { color: 'var(--novaArc-elements-textSecondary)' }
                }
              >
                <span>{icon}</span>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Content panels ───────────────────────────────────────── */}
      <main className="max-w-5xl mx-auto px-6 py-12">
        {/* Docs */}
        {activeTab === 'docs' && (
          <section id="docs">
            <div className="flex items-center justify-between mb-8">
              <h2 className="text-2xl font-bold">Documentation</h2>
              <Link to="/help" className="text-sm text-accent-500 hover:underline">
                Browse all docs →
              </Link>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {DOC_SECTIONS.map(({ icon, title, desc, href, tag }) => (
                <Link
                  key={title}
                  to={href}
                  className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5 hover:border-accent-500/30 hover:bg-novaArc-elements-background-depth-3 transition-all"
                >
                  <div className="flex items-start justify-between mb-3">
                    <span className="text-2xl">{icon}</span>
                    <span className="text-xs font-medium text-novaArc-elements-textSecondary bg-novaArc-elements-background-depth-3 px-2 py-0.5 rounded-full">
                      {tag}
                    </span>
                  </div>
                  <h3 className="font-semibold text-novaArc-elements-textPrimary mb-1">{title}</h3>
                  <p className="text-sm text-novaArc-elements-textSecondary leading-relaxed">{desc}</p>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Blog */}
        {activeTab === 'blog' && (
          <section id="blog">
            <div className="flex items-center justify-between mb-8">
              <h2 className="text-2xl font-bold">Blog</h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              {BLOG_POSTS.map((post) => (
                <article
                  key={post.title}
                  className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5 hover:border-accent-500/30 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 mb-3">
                    <span className="text-xs font-medium text-accent-500 bg-accent-500/10 px-2 py-0.5 rounded-full">
                      {post.tag}
                    </span>
                    <span className="text-xs text-novaArc-elements-textSecondary">{post.readTime} read</span>
                  </div>
                  <h3 className="font-semibold text-novaArc-elements-textPrimary mb-2 leading-snug">
                    {post.title}
                  </h3>
                  <p className="text-sm text-novaArc-elements-textSecondary leading-relaxed mb-3 line-clamp-2">
                    {post.excerpt}
                  </p>
                  <p className="text-xs text-novaArc-elements-textSecondary">{post.date}</p>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* Tutorials */}
        {activeTab === 'tutorials' && (
          <section id="tutorials">
            <div className="flex items-center justify-between mb-8">
              <h2 className="text-2xl font-bold">Video Tutorials</h2>
              <a
                href="https://youtube.com/@novaarc"
                target="_blank"
                rel="noopener noreferrer"
                className="text-sm text-accent-500 hover:underline"
              >
                YouTube channel →
              </a>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              {TUTORIALS.map((t) => (
                <div
                  key={t.title}
                  className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-hidden hover:border-accent-500/30 transition-colors"
                >
                  <div className="h-36 bg-novaArc-elements-background-depth-3 flex items-center justify-center text-5xl">
                    {t.thumb}
                  </div>
                  <div className="p-4">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-xs bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary px-2 py-0.5 rounded-full">
                        {t.level}
                      </span>
                      <span className="text-xs text-novaArc-elements-textSecondary">{t.duration}</span>
                    </div>
                    <h3 className="font-semibold text-novaArc-elements-textPrimary mb-1">{t.title}</h3>
                    <p className="text-sm text-novaArc-elements-textSecondary leading-relaxed">{t.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Templates */}
        {activeTab === 'templates' && (
          <section id="templates">
            <div className="flex items-center justify-between mb-8">
              <h2 className="text-2xl font-bold">Starter Templates</h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {TEMPLATES.map(({ icon, name, desc, stack, badge }) => (
                <div
                  key={name}
                  className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5 hover:border-accent-500/30 transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between mb-3">
                    <span className="text-2xl">{icon}</span>
                    {badge && (
                      <span className="text-xs font-semibold text-accent-500 bg-accent-500/10 px-2 py-0.5 rounded-full">
                        {badge}
                      </span>
                    )}
                  </div>
                  <h3 className="font-semibold text-novaArc-elements-textPrimary mb-1">{name}</h3>
                  <p className="text-sm text-novaArc-elements-textSecondary leading-relaxed mb-3">{desc}</p>
                  <p className="text-xs text-novaArc-elements-textSecondary font-mono">{stack}</p>
                  <button
                    type="button"
                    className="mt-4 w-full py-2 rounded-lg text-sm font-medium text-white transition-colors"
                    style={{ background: 'linear-gradient(135deg, #7C3AED 0%, #A855F7 100%)' }}
                    onClick={() => {}}
                  >
                    Use this template →
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      {/* ── Footer CTA ───────────────────────────────────────────── */}
      <section className="py-16 px-6 text-center border-t border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2">
        <div className="max-w-xl mx-auto">
          <h2 className="text-2xl font-bold mb-3">Start building now</h2>
          <p className="text-novaArc-elements-textSecondary mb-6">
            You have all the resources. Now make something.
          </p>
          <Link
            to="/signup"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-accent-600 hover:bg-accent-700 text-white font-semibold transition-colors"
          >
            Get started free →
          </Link>
        </div>
      </section>
    </div>
  );
}
