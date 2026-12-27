/**
 * blog.$slug.tsx — Individual blog post page (route: /blog/:slug)
 *
 * Renders a single published cms_article of type 'blog'.
 * Content is stored as Markdown and rendered as HTML.
 */
import type { LoaderFunctionArgs, MetaFunction } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { queryOne } from '~/lib/db/client';
import { MarketingNav } from '~/components/marketing/MarketingNav';

interface Article {
  id: string;
  title: string;
  slug: string;
  summary: string;
  content: string;
  author: string;
  tags: string;
  published_at: string | null;
  created_at: string;
}

interface LoaderData {
  article: Article;
}

export const meta: MetaFunction<typeof loader> = ({ data }) => {
  if (!data || !('article' in data)) return [{ title: 'Not Found | NovaArc' }];
  const a = (data as LoaderData).article;
  return [
    { title: `${a.title} | NovaArc Blog` },
    { name: 'description', content: a.summary || a.title },
    { property: 'og:title', content: a.title },
    { property: 'og:description', content: a.summary || '' },
  ];
};

export async function loader({ context, params }: LoaderFunctionArgs): Promise<LoaderData> {
  const env = context.cloudflare.env;
  const slug = params.slug ?? '';

  let article: Article | null = null;
  try {
    article = await queryOne<Article>(
      env.DB,
      `SELECT id, title, slug, summary, content, author, tags, published_at, created_at
       FROM cms_articles WHERE type = 'blog' AND slug = ? AND status = 'published'`,
      slug,
    );
  } catch {
    // Table not yet available
  }

  if (!article) {
    throw new Response('Not Found', { status: 404 });
  }

  return { article };
}

function formatDate(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
}

/** Very simple Markdown → HTML converter for basic formatting */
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
    .replace(/\n\n/g, '</p><p>')
    .replace(/^(?!<[hula])/gm, '')
    .replace(/^(.+)$/gm, (line) => {
      if (/^<[h1-6ul]/.test(line)) return line;
      return `<p>${line}</p>`;
    });
}

export default function BlogPostPage() {
  const { article } = useLoaderData<typeof loader>() as LoaderData;

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      <main className="max-w-3xl mx-auto px-6 pt-32 pb-24">
        {/* Breadcrumb */}
        <div className="flex items-center gap-2 text-sm text-novaArc-elements-textSecondary mb-8">
          <Link to="/blog" className="hover:text-novaArc-elements-textPrimary transition-colors">Blog</Link>
          <span>/</span>
          <span className="truncate">{article.title}</span>
        </div>

        {/* Header */}
        <header className="mb-10 space-y-4">
          {article.tags && (
            <div className="flex items-center gap-2 flex-wrap">
              {article.tags.split(',').filter(Boolean).map((tag) => (
                <span key={tag} className="text-xs font-medium px-2 py-0.5 rounded-full bg-accent/15 text-accent">
                  {tag.trim()}
                </span>
              ))}
            </div>
          )}
          <h1 className="text-3xl sm:text-4xl font-bold leading-tight">{article.title}</h1>
          {article.summary && (
            <p className="text-lg text-novaArc-elements-textSecondary leading-relaxed">{article.summary}</p>
          )}
          <div className="flex items-center gap-3 text-sm text-novaArc-elements-textSecondary pt-2 border-t border-novaArc-elements-borderColor">
            {article.author && <span>By <strong className="text-novaArc-elements-textPrimary">{article.author}</strong></span>}
            <span>{formatDate(article.published_at)}</span>
          </div>
        </header>

        {/* Content */}
        {article.content ? (
          <div
            className="prose prose-invert prose-sm sm:prose-base max-w-none
              prose-headings:font-bold prose-headings:text-novaArc-elements-textPrimary
              prose-p:text-novaArc-elements-textSecondary prose-p:leading-relaxed
              prose-a:text-accent prose-a:no-underline hover:prose-a:underline
              prose-code:bg-novaArc-elements-background-depth-3 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded
              prose-strong:text-novaArc-elements-textPrimary
              prose-li:text-novaArc-elements-textSecondary"
            dangerouslySetInnerHTML={{ __html: markdownToHtml(article.content) }}
          />
        ) : (
          <p className="text-novaArc-elements-textSecondary italic">No content yet.</p>
        )}

        {/* Back */}
        <div className="mt-16 pt-8 border-t border-novaArc-elements-borderColor">
          <Link to="/blog" className="text-sm text-novaArc-elements-textSecondary hover:text-accent transition-colors">← Back to Blog</Link>
        </div>
      </main>
    </div>
  );
}
