/**
 * admin.content.tsx — Admin content management hub (route: /admin/content)
 *
 * Provides an overview of all CMS-managed content across the marketing site.
 * Links to sub-pages for editing specific content types.
 *
 * Protected: admin only.
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';
import { queryOne } from '~/lib/db/client';

interface LoaderData {
  admin: { email: string };
  jobCount: number;
  activeJobCount: number;
  articleCounts: Record<string, number>;
}

// ── Auth helper ───────────────────────────────────────────────────────────────

async function assertAdmin(
  request: Request,
  env: Env,
  requestId: string,
): Promise<{ id: string; email: string; displayName: string }> {
  const ip = getClientIp(request);
  const user = await requireAuth(request, env, requestId);
  await requireAdmin(user, env.DB, requestId, ip);
  return user;
}

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs): Promise<LoaderData | Response> {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await assertAdmin(request, env, requestId);
  } catch (r) {
    if (r instanceof Response) {
      return r.status === 401
        ? new Response(null, { status: 302, headers: { Location: '/login' } }) as any
        : (r as any);
    }
    throw r;
  }

  // Try to read job counts — table may not exist yet
  let jobCount = 0;
  let activeJobCount = 0;
  try {
    const totalRow = await queryOne<{ count: number }>(
      env.DB, `SELECT COUNT(*) as count FROM cms_jobs WHERE is_active != -1`,
    );
    const activeRow = await queryOne<{ count: number }>(
      env.DB, `SELECT COUNT(*) as count FROM cms_jobs WHERE is_active = 1`,
    );
    jobCount = totalRow?.count ?? 0;
    activeJobCount = activeRow?.count ?? 0;
  } catch {
    // Table doesn't exist yet — will be created on first visit to /admin/content/careers
  }

  // Query cms_articles counts per type
  const articleCounts: Record<string, number> = {};
  try {
    const rows = await queryOne<null>(env.DB, `SELECT 1 FROM cms_articles LIMIT 1`);
    // Table exists — query counts per type
    const blogRow = await queryOne<{ count: number }>(env.DB, `SELECT COUNT(*) as count FROM cms_articles WHERE type='blog' AND status='published'`);
    const changelogRow = await queryOne<{ count: number }>(env.DB, `SELECT COUNT(*) as count FROM cms_articles WHERE type='changelog' AND status='published'`);
    const docsRow = await queryOne<{ count: number }>(env.DB, `SELECT COUNT(*) as count FROM cms_articles WHERE type='docs' AND status='published'`);
    const caseRow = await queryOne<{ count: number }>(env.DB, `SELECT COUNT(*) as count FROM cms_articles WHERE type='case-studies' AND status='published'`);
    articleCounts['blog'] = blogRow?.count ?? 0;
    articleCounts['changelog'] = changelogRow?.count ?? 0;
    articleCounts['docs'] = docsRow?.count ?? 0;
    articleCounts['case-studies'] = caseRow?.count ?? 0;
  } catch {
    // Table not yet created
  }

  return { admin: { email: user.email }, jobCount, activeJobCount, articleCounts };
}

// ── Content sections config ───────────────────────────────────────────────────

const SECTIONS = [
  {
    icon: '💼',
    title: 'Careers',
    desc: 'Post, edit, and manage job openings. Changes appear live on the public /careers page.',
    href: '/admin/content/careers',
    publicHref: '/careers',
    badge: null as string | null,
    badgeKey: 'jobs' as const,
  },
  {
    icon: '�',
    title: 'Blog',
    desc: 'Manage blog posts shown on /blog.',
    href: '/admin/content/blog',
    publicHref: '/blog',
    badge: null as string | null,
    badgeKey: 'blog' as const,
  },
  {
    icon: '📣',
    title: 'Changelog',
    desc: 'Publish product update notes shown on /changelog.',
    href: '/admin/content/changelog',
    publicHref: '/changelog',
    badge: null as string | null,
    badgeKey: 'changelog' as const,
  },
  {
    icon: '📚',
    title: 'Docs',
    desc: 'Edit documentation articles shown on /docs.',
    href: '/admin/content/docs',
    publicHref: '/docs',
    badge: null as string | null,
    badgeKey: 'docs' as const,
  },
  {
    icon: '🏆',
    title: 'Case Studies',
    desc: 'Manage customer case studies on /case-studies.',
    href: '/admin/content/case-studies',
    publicHref: '/case-studies',
    badge: null as string | null,
    badgeKey: 'case-studies' as const,
  },
] as const;

// ── Page ──────────────────────────────────────────────────────────────────────

export default function AdminContent() {
  const { admin, jobCount, activeJobCount, articleCounts } = useLoaderData<typeof loader>() as LoaderData;

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      {/* Header */}
      <header className="border-b border-novaArc-elements-borderColor px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link
            to="/admin"
            className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary text-sm transition-colors"
          >
            ← Admin
          </Link>
          <span className="text-novaArc-elements-borderColor">/</span>
          <span className="text-sm font-semibold">Content</span>
        </div>
        <div className="flex items-center gap-4 text-sm text-novaArc-elements-textSecondary">
          <span>{admin.email}</span>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8 space-y-8">
        {/* Title */}
        <div>
          <h1 className="text-2xl font-bold">Content Management</h1>
          <p className="text-novaArc-elements-textSecondary text-sm mt-1">
            Edit the content displayed on public marketing pages without redeploying.
          </p>
        </div>

        {/* Stats row */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-5 py-4">
            <p className="text-2xl font-bold">{jobCount}</p>
            <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">Total job postings</p>
          </div>
          <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-5 py-4">
            <p className="text-2xl font-bold text-green-400">{activeJobCount}</p>
            <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">Live job postings</p>
          </div>
          <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-5 py-4">
            <p className="text-2xl font-bold">{SECTIONS.filter((s) => !s.badge).length}</p>
            <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">Sections available</p>
          </div>
        </div>

        {/* Section cards */}
        <section>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-novaArc-elements-textSecondary mb-4">
            Manage sections
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {SECTIONS.map((section) => {
              const isAvailable = !section.badge;
              const jobBadge =
                section.badgeKey === 'jobs'
                  ? `${activeJobCount} live · ${jobCount} total`
                  : section.badgeKey && articleCounts[section.badgeKey] !== undefined
                  ? `${articleCounts[section.badgeKey]} published`
                  : null;

              return (
                <div
                  key={section.title}
                  className="relative rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5"
                  style={!isAvailable ? { opacity: 0.6 } : {}}
                >
                  {/* Coming soon overlay badge */}
                  {section.badge && (
                    <span className="absolute top-3 right-3 text-xs font-medium text-novaArc-elements-textSecondary bg-novaArc-elements-background-depth-3 px-2 py-0.5 rounded-full">
                      {section.badge}
                    </span>
                  )}

                  <div className="text-2xl mb-3">{section.icon}</div>
                  <h3 className="font-semibold text-novaArc-elements-textPrimary mb-1">
                    {section.title}
                  </h3>
                  <p className="text-sm text-novaArc-elements-textSecondary leading-relaxed mb-4">
                    {section.desc}
                  </p>

                  {jobBadge && (
                    <p className="text-xs font-medium text-green-400 mb-3">{jobBadge}</p>
                  )}

                  <div className="flex items-center gap-2">
                    {isAvailable ? (
                      <Link
                        to={section.href}
                        className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-accent-600 hover:bg-accent-700 text-white transition-colors"
                      >
                        Manage →
                      </Link>
                    ) : (
                      <span className="text-xs font-medium text-novaArc-elements-textSecondary px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor">
                        Not available
                      </span>
                    )}
                    <a
                      href={section.publicHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
                    >
                      Preview ↗
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Help note */}
        <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-5 py-4 flex gap-3">
          <span className="text-lg">💡</span>
          <div>
            <p className="text-sm font-medium text-novaArc-elements-textPrimary">
              Changes go live instantly
            </p>
            <p className="text-sm text-novaArc-elements-textSecondary mt-0.5">
              All edits are stored in D1 and reflected on the public pages immediately — no
              redeployment needed. Archived content is soft-deleted and can be restored at any time.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
