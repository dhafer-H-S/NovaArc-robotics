/**
 * blog.tsx — Public blog listing page (route: /blog)
 *
 * Loads published articles of type 'blog' from cms_articles.
 * Falls back to an empty state with a call-to-action when no posts exist yet.
 */
import type { LoaderFunctionArgs, MetaFunction } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { queryMany } from '~/lib/db/client';
import { MarketingNav } from '~/components/marketing/MarketingNav';

export const meta: MetaFunction = () => [
  { title: 'Blog | NovaArc' },
  { name: 'description', content: 'Engineering insights, product updates, and founder stories from the NovaArc team.' },
  { property: 'og:title', content: 'NovaArc Blog' },
  { property: 'og:description', content: 'Stories, insights, and updates from the team building the future of software development.' },
];

interface Article {
  id: string;
  title: string;
  slug: string;
  summary: string;
  author: string;
  tags: string;
  published_at: string | null;
  created_at: string;
}

interface LoaderData {
  articles: Article[];
}

export async function loader({ context }: LoaderFunctionArgs): Promise<LoaderData> {
  const env = context.cloudflare.env;
  let articles: Article[] = [];
  try {
    articles = await queryMany<Article>(
      env.DB,
      `SELECT id, title, slug, summary, author, tags, published_at, created_at
       FROM cms_articles
       WHERE type = 'blog' AND status = 'published'
       ORDER BY published_at DESC, created_at DESC
       LIMIT 50`,
    );
  } catch {
    // Table not yet created or empty
  }
  return { articles };
}

function formatDate(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
}

const TAG_COLORS: Record<string, string> = {
  Engineering: 'bg-blue-500/15 text-blue-400',
  Product: 'bg-purple-500/15 text-purple-400',
  Design: 'bg-pink-500/15 text-pink-400',
  Guide: 'bg-green-500/15 text-green-400',
  Infrastructure: 'bg-orange-500/15 text-orange-400',
  'Case Study': 'bg-yellow-500/15 text-yellow-400',
};
function tagColor(tag: string) {
  return TAG_COLORS[tag] ?? 'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary';
}

export default function BlogPage() {
  const { articles } = useLoaderData<typeof loader>() as LoaderData;
  const featured = articles[0];
  const rest = articles.slice(1);

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      {/* Hero */}
      <section className="pt-32 pb-16 px-6 text-center max-w-3xl mx-auto">
        <h1 className="text-4xl sm:text-5xl font-bold leading-tight mb-4">The NovaArc Blog</h1>
        <p className="text-lg text-novaArc-elements-textSecondary">
          Engineering deep-dives, product announcements, and founder stories.
        </p>
      </section>

      <main className="max-w-5xl mx-auto px-6 pb-24 space-y-12">
        {articles.length === 0 ? (
          <div className="text-center py-20 space-y-4">
            <div className="text-5xl">✍️</div>
            <h2 className="text-xl font-semibold">No posts yet</h2>
            <p className="text-novaArc-elements-textSecondary">Check back soon — we're writing!</p>
          </div>
        ) : (
          <>
            {/* Featured */}
            {featured && (
              <Link
                to={`/blog/${featured.slug}`}
                className="group block rounded-2xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 hover:border-accent/40 transition-colors overflow-hidden"
              >
                <div className="p-8 sm:p-10">
                  <div className="flex items-center gap-2 mb-4 flex-wrap">
                    {featured.tags.split(',').filter(Boolean).slice(0, 2).map((tag) => (
                      <span key={tag} className={`text-xs font-medium px-2 py-0.5 rounded-full ${tagColor(tag.trim())}`}>
                        {tag.trim()}
                      </span>
                    ))}
                    <span className="text-xs text-novaArc-elements-textSecondary">{formatDate(featured.published_at)}</span>
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-bold mb-3 group-hover:text-accent transition-colors">
                    {featured.title}
                  </h2>
                  {featured.summary && (
                    <p className="text-novaArc-elements-textSecondary leading-relaxed mb-4">{featured.summary}</p>
                  )}
                  {featured.author && (
                    <p className="text-sm text-novaArc-elements-textSecondary">By {featured.author}</p>
                  )}
                </div>
              </Link>
            )}

            {/* Rest */}
            {rest.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                {rest.map((article) => (
                  <Link
                    key={article.id}
                    to={`/blog/${article.slug}`}
                    className="group block rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 hover:border-accent/40 transition-colors p-6"
                  >
                    <div className="flex items-center gap-2 mb-3 flex-wrap">
                      {article.tags.split(',').filter(Boolean).slice(0, 1).map((tag) => (
                        <span key={tag} className={`text-xs font-medium px-2 py-0.5 rounded-full ${tagColor(tag.trim())}`}>
                          {tag.trim()}
                        </span>
                      ))}
                      <span className="text-xs text-novaArc-elements-textSecondary">{formatDate(article.published_at)}</span>
                    </div>
                    <h3 className="font-semibold mb-2 group-hover:text-accent transition-colors line-clamp-2">
                      {article.title}
                    </h3>
                    {article.summary && (
                      <p className="text-sm text-novaArc-elements-textSecondary line-clamp-3">{article.summary}</p>
                    )}
                  </Link>
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {/* Footer CTA */}
      <footer className="border-t border-novaArc-elements-borderColor py-12 px-6 text-center">
        <p className="text-novaArc-elements-textSecondary text-sm mb-4">Ready to start building?</p>
        <Link to="/signup" className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-accent text-white font-medium hover:bg-accent/90 transition-colors">
          Get started free →
        </Link>
      </footer>
    </div>
  );
}
