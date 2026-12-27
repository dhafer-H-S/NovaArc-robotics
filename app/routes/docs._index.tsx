/**
 * docs.tsx — Public documentation index (route: /docs)
 *
 * Lists published articles of type 'docs' from cms_articles.
 * Grouped by tag/category.
 */
import type { LoaderFunctionArgs, MetaFunction } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { queryMany } from '~/lib/db/client';
import { MarketingNav } from '~/components/marketing/MarketingNav';

export const meta: MetaFunction = () => [
  { title: 'Documentation | NovaArc' },
  { name: 'description', content: 'Guides, API references, and tutorials for building with NovaArc.' },
  { property: 'og:title', content: 'NovaArc Docs' },
  { property: 'og:description', content: 'Everything you need to build and ship faster with NovaArc.' },
];

interface Doc {
  id: string;
  title: string;
  slug: string;
  summary: string;
  tags: string;
  display_order: number;
  published_at: string | null;
}

interface LoaderData { docs: Doc[]; }

export async function loader({ context }: LoaderFunctionArgs): Promise<LoaderData> {
  const env = context.cloudflare.env;
  let docs: Doc[] = [];
  try {
    docs = await queryMany<Doc>(
      env.DB,
      `SELECT id, title, slug, summary, tags, display_order, published_at
       FROM cms_articles
       WHERE type = 'docs' AND status = 'published'
       ORDER BY display_order DESC, created_at ASC
       LIMIT 200`,
    );
  } catch { /* Table not yet available */ }
  return { docs };
}

export default function DocsPage() {
  const { docs } = useLoaderData<typeof loader>() as LoaderData;

  // Group docs by first tag
  const groups: Record<string, Doc[]> = {};
  for (const doc of docs) {
    const firstTag = doc.tags.split(',')[0]?.trim() || 'General';
    if (!groups[firstTag]) groups[firstTag] = [];
    groups[firstTag].push(doc);
  }
  const groupEntries = Object.entries(groups);

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      {/* Hero */}
      <section className="pt-32 pb-12 px-6 text-center max-w-2xl mx-auto">
        <h1 className="text-4xl sm:text-5xl font-bold mb-4">Documentation</h1>
        <p className="text-lg text-novaArc-elements-textSecondary">
          Everything you need to build, deploy, and scale your ideas with NovaArc.
        </p>
      </section>

      <main className="max-w-5xl mx-auto px-6 pb-24 space-y-12">
        {docs.length === 0 ? (
          <div className="text-center py-20 space-y-4">
            <div className="text-5xl">📚</div>
            <h2 className="text-xl font-semibold">Docs coming soon</h2>
            <p className="text-novaArc-elements-textSecondary">We're working on comprehensive documentation. Check back shortly.</p>
            <Link to="/help" className="inline-flex items-center gap-1.5 text-sm text-accent hover:underline mt-2">
              Visit Help Center →
            </Link>
          </div>
        ) : (
          <>
            {/* Quick search hint */}
            <div className="flex items-center gap-3 px-4 py-3 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary text-sm">
              <div className="i-ph:magnifying-glass text-base" />
              <span>Browse below or use <kbd className="px-1.5 py-0.5 rounded bg-novaArc-elements-background-depth-3 text-xs font-mono">⌘ K</kbd> in the app to search docs.</span>
            </div>

            {groupEntries.map(([group, items]) => (
              <section key={group}>
                <h2 className="text-sm font-semibold uppercase tracking-wider text-novaArc-elements-textSecondary mb-4">
                  {group}
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {items.map((doc) => (
                    <Link
                      key={doc.id}
                      to={`/docs/${doc.slug}`}
                      className="group block rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 hover:border-accent/40 transition-colors p-5"
                    >
                      <h3 className="font-semibold mb-1.5 group-hover:text-accent transition-colors">{doc.title}</h3>
                      {doc.summary && (
                        <p className="text-sm text-novaArc-elements-textSecondary line-clamp-2">{doc.summary}</p>
                      )}
                    </Link>
                  ))}
                </div>
              </section>
            ))}
          </>
        )}
      </main>

      <footer className="border-t border-novaArc-elements-borderColor py-12 px-6 text-center">
        <p className="text-novaArc-elements-textSecondary text-sm mb-1">Can't find what you're looking for?</p>
        <Link to="/help" className="text-accent hover:underline text-sm">Visit the Help Center →</Link>
      </footer>
    </div>
  );
}
