/**
 * changelog.tsx — Public changelog page (route: /changelog)
 *
 * Loads published articles of type 'changelog' from cms_articles.
 * Displays entries in reverse-chronological order.
 */
import type { LoaderFunctionArgs, MetaFunction } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { queryMany } from '~/lib/db/client';
import { MarketingNav } from '~/components/marketing/MarketingNav';

export const meta: MetaFunction = () => [
  { title: 'Changelog | NovaArc' },
  { name: 'description', content: "See what's new in NovaArc — product updates, new features, and improvements." },
  { property: 'og:title', content: 'NovaArc Changelog' },
  { property: 'og:description', content: 'Every improvement, big and small.' },
];

interface Entry {
  id: string;
  title: string;
  slug: string;
  summary: string;
  content: string;
  tags: string;
  published_at: string | null;
  created_at: string;
}

interface LoaderData { entries: Entry[]; }

export async function loader({ context }: LoaderFunctionArgs): Promise<LoaderData> {
  const env = context.cloudflare.env;
  let entries: Entry[] = [];
  try {
    entries = await queryMany<Entry>(
      env.DB,
      `SELECT id, title, slug, summary, content, tags, published_at, created_at
       FROM cms_articles
       WHERE type = 'changelog' AND status = 'published'
       ORDER BY published_at DESC, created_at DESC
       LIMIT 100`,
    );
  } catch { /* Table not yet available */ }
  return { entries };
}

function formatDate(iso: string | null): string {
  if (!iso) return '';
  try { return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }); }
  catch { return iso.slice(0, 10); }
}

/** Simple Markdown → HTML for changelog content */
function markdownToHtml(md: string): string {
  return md
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/^### (.+)$/gm, '<h3 class="text-base font-semibold text-novaArc-elements-textPrimary mt-4 mb-1">$1</h3>')
    .replace(/^## (.+)$/gm, '<h2 class="text-lg font-bold text-novaArc-elements-textPrimary mt-5 mb-2">$1</h2>')
    .replace(/^# (.+)$/gm, '<h1 class="text-xl font-bold text-novaArc-elements-textPrimary mt-6 mb-2">$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code class="bg-novaArc-elements-background-depth-3 px-1 rounded text-sm">$1</code>')
    .replace(/^\- (.+)$/gm, '<li class="ml-4 text-novaArc-elements-textSecondary text-sm">$1</li>')
    .replace(/\n\n/g, '\n')
    .replace(/^(?!<[hli])(.+)$/gm, '<p class="text-novaArc-elements-textSecondary text-sm leading-relaxed">$1</p>');
}

const TAG_PILL: Record<string, string> = {
  feature: 'bg-green-500/15 text-green-400',
  fix: 'bg-yellow-500/15 text-yellow-500',
  improvement: 'bg-blue-500/15 text-blue-400',
  breaking: 'bg-red-500/15 text-red-400',
  security: 'bg-purple-500/15 text-purple-400',
};

export default function ChangelogPage() {
  const { entries } = useLoaderData<typeof loader>() as LoaderData;

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      {/* Hero */}
      <section className="pt-32 pb-12 px-6 text-center max-w-2xl mx-auto">
        <h1 className="text-4xl sm:text-5xl font-bold mb-4">Changelog</h1>
        <p className="text-lg text-novaArc-elements-textSecondary">Every update, improvement, and fix — documented.</p>
      </section>

      <main className="max-w-3xl mx-auto px-6 pb-24">
        {entries.length === 0 ? (
          <div className="text-center py-20 space-y-4">
            <div className="text-5xl">📣</div>
            <h2 className="text-xl font-semibold">No entries yet</h2>
            <p className="text-novaArc-elements-textSecondary">Check back soon for product updates.</p>
          </div>
        ) : (
          <div className="relative">
            {/* Timeline line */}
            <div className="absolute left-[7px] top-0 bottom-0 w-px bg-novaArc-elements-borderColor" aria-hidden="true" />

            <div className="space-y-10">
              {entries.map((entry) => (
                <div key={entry.id} className="relative pl-8">
                  {/* Dot */}
                  <div className="absolute left-0 top-1.5 w-3.5 h-3.5 rounded-full bg-accent ring-2 ring-novaArc-elements-background-depth-1" />

                  <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-6">
                    <div className="flex items-center gap-2 mb-3 flex-wrap">
                      {entry.tags.split(',').filter(Boolean).map((tag) => (
                        <span
                          key={tag}
                          className={`text-xs font-medium px-2 py-0.5 rounded-full ${TAG_PILL[tag.trim().toLowerCase()] ?? 'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary'}`}
                        >
                          {tag.trim()}
                        </span>
                      ))}
                      <time className="text-xs text-novaArc-elements-textSecondary ml-auto">
                        {formatDate(entry.published_at)}
                      </time>
                    </div>

                    <h2 className="text-lg font-bold mb-2">{entry.title}</h2>

                    {entry.summary && (
                      <p className="text-novaArc-elements-textSecondary text-sm mb-4">{entry.summary}</p>
                    )}

                    {entry.content && (
                      <div
                        className="border-t border-novaArc-elements-borderColor pt-4 mt-4"
                        dangerouslySetInnerHTML={{ __html: markdownToHtml(entry.content) }}
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-novaArc-elements-borderColor py-12 px-6 text-center">
        <p className="text-novaArc-elements-textSecondary text-sm mb-4">Want early access to new features?</p>
        <Link to="/signup" className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-accent text-white font-medium hover:bg-accent/90 transition-colors">
          Get started free →
        </Link>
      </footer>
    </div>
  );
}
