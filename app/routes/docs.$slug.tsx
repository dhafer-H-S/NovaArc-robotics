/**
 * docs.$slug.tsx — Individual documentation page (route: /docs/:slug)
 */
import type { LoaderFunctionArgs, MetaFunction } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { queryOne, queryMany } from '~/lib/db/client';
import { MarketingNav } from '~/components/marketing/MarketingNav';

interface Doc {
  id: string;
  title: string;
  slug: string;
  summary: string;
  content: string;
  tags: string;
  published_at: string | null;
}

interface LoaderData {
  doc: Doc;
  related: Pick<Doc, 'id' | 'title' | 'slug' | 'summary'>[];
}

export const meta: MetaFunction<typeof loader> = ({ data }) => {
  if (!data || !('doc' in data)) return [{ title: 'Not Found | NovaArc' }];
  const d = (data as LoaderData).doc;
  return [
    { title: `${d.title} | NovaArc Docs` },
    { name: 'description', content: d.summary || d.title },
    { property: 'og:title', content: d.title },
    { property: 'og:description', content: d.summary || '' },
  ];
};

export async function loader({ context, params }: LoaderFunctionArgs): Promise<LoaderData> {
  const env = context.cloudflare.env;
  const slug = params.slug ?? '';

  let doc: Doc | null = null;
  try {
    doc = await queryOne<Doc>(
      env.DB,
      `SELECT id, title, slug, summary, content, tags, published_at
       FROM cms_articles WHERE type = 'docs' AND slug = ? AND status = 'published'`,
      slug,
    );
  } catch { /* Table not yet available */ }

  if (!doc) throw new Response('Not Found', { status: 404 });

  // Related docs (same first tag, excluding current)
  const firstTag = doc.tags.split(',')[0]?.trim() || '';
  let related: Pick<Doc, 'id' | 'title' | 'slug' | 'summary'>[] = [];
  if (firstTag) {
    try {
      related = await queryMany<Pick<Doc, 'id' | 'title' | 'slug' | 'summary'>>(
        env.DB,
        `SELECT id, title, slug, summary FROM cms_articles
         WHERE type = 'docs' AND status = 'published' AND id != ? AND tags LIKE ?
         ORDER BY display_order DESC LIMIT 4`,
        doc.id,
        `%${firstTag}%`,
      );
    } catch { /* ignore */ }
  }

  return { doc, related };
}

function markdownToHtml(md: string): string {
  return md
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/^\- (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>.*<\/li>\n?)+/g, (m) => `<ul>${m}</ul>`)
    .replace(/\[(.+?)\]\((.+?)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\n\n+/g, '</p><p>')
    .replace(/^(?!<)(.+)$/gm, (line) => {
      if (/^<[hula]/.test(line)) return line;
      return `<p>${line}</p>`;
    });
}

export default function DocPage() {
  const { doc, related } = useLoaderData<typeof loader>() as LoaderData;

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      <div className="max-w-5xl mx-auto px-6 pt-32 pb-24 flex gap-12">
        {/* Main content */}
        <main className="flex-1 min-w-0">
          {/* Breadcrumb */}
          <div className="flex items-center gap-2 text-sm text-novaArc-elements-textSecondary mb-8">
            <Link to="/docs" className="hover:text-novaArc-elements-textPrimary transition-colors">Docs</Link>
            <span>/</span>
            <span className="truncate">{doc.title}</span>
          </div>

          <header className="mb-8 space-y-3">
            {doc.tags && (
              <div className="flex gap-2 flex-wrap">
                {doc.tags.split(',').filter(Boolean).map((tag) => (
                  <span key={tag} className="text-xs px-2 py-0.5 rounded-full bg-accent/15 text-accent font-medium">
                    {tag.trim()}
                  </span>
                ))}
              </div>
            )}
            <h1 className="text-3xl sm:text-4xl font-bold">{doc.title}</h1>
            {doc.summary && (
              <p className="text-lg text-novaArc-elements-textSecondary">{doc.summary}</p>
            )}
          </header>

          {doc.content ? (
            <div
              className="prose prose-invert prose-sm sm:prose-base max-w-none
                prose-headings:font-bold prose-headings:text-novaArc-elements-textPrimary
                prose-p:text-novaArc-elements-textSecondary prose-p:leading-relaxed
                prose-a:text-accent prose-a:no-underline hover:prose-a:underline
                prose-code:bg-novaArc-elements-background-depth-3 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded
                prose-strong:text-novaArc-elements-textPrimary
                prose-li:text-novaArc-elements-textSecondary"
              dangerouslySetInnerHTML={{ __html: markdownToHtml(doc.content) }}
            />
          ) : (
            <p className="text-novaArc-elements-textSecondary italic">Content coming soon.</p>
          )}

          <div className="mt-12 pt-8 border-t border-novaArc-elements-borderColor">
            <Link to="/docs" className="text-sm text-novaArc-elements-textSecondary hover:text-accent transition-colors">← Back to Docs</Link>
          </div>
        </main>

        {/* Related sidebar */}
        {related.length > 0 && (
          <aside className="hidden lg:block w-60 shrink-0">
            <div className="sticky top-24">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-novaArc-elements-textSecondary mb-4">
                Related
              </h3>
              <div className="space-y-2">
                {related.map((r) => (
                  <Link
                    key={r.id}
                    to={`/docs/${r.slug}`}
                    className="block text-sm text-novaArc-elements-textSecondary hover:text-accent transition-colors py-1.5 border-l-2 border-transparent hover:border-accent pl-3"
                  >
                    {r.title}
                  </Link>
                ))}
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
