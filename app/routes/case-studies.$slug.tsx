/**
 * case-studies.$slug.tsx — Individual case study page (route: /case-studies/:slug)
 */
import type { LoaderFunctionArgs, MetaFunction } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { queryOne } from '~/lib/db/client';
import { MarketingNav } from '~/components/marketing/MarketingNav';

interface CaseStudy {
  id: string;
  title: string;
  slug: string;
  summary: string;
  content: string;
  author: string;
  tags: string;
  published_at: string | null;
}

interface LoaderData { cs: CaseStudy; }

export const meta: MetaFunction<typeof loader> = ({ data }) => {
  if (!data || !('cs' in data)) return [{ title: 'Not Found | NovaArc' }];
  const cs = (data as LoaderData).cs;
  return [
    { title: `${cs.title} | NovaArc Case Studies` },
    { name: 'description', content: cs.summary || cs.title },
    { property: 'og:title', content: cs.title },
    { property: 'og:description', content: cs.summary || '' },
  ];
};

export async function loader({ context, params }: LoaderFunctionArgs): Promise<LoaderData> {
  const env = context.cloudflare.env;
  const slug = params.slug ?? '';

  let cs: CaseStudy | null = null;
  try {
    cs = await queryOne<CaseStudy>(
      env.DB,
      `SELECT id, title, slug, summary, content, author, tags, published_at
       FROM cms_articles WHERE type = 'case-studies' AND slug = ? AND status = 'published'`,
      slug,
    );
  } catch { /* Table not yet available */ }

  if (!cs) throw new Response('Not Found', { status: 404 });
  return { cs };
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

function formatDate(iso: string | null): string {
  if (!iso) return '';
  try { return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }); }
  catch { return iso.slice(0, 10); }
}

export default function CaseStudyPage() {
  const { cs } = useLoaderData<typeof loader>() as LoaderData;

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      <main className="max-w-3xl mx-auto px-6 pt-32 pb-24">
        {/* Breadcrumb */}
        <div className="flex items-center gap-2 text-sm text-novaArc-elements-textSecondary mb-8">
          <Link to="/case-studies" className="hover:text-novaArc-elements-textPrimary transition-colors">Case Studies</Link>
          <span>/</span>
          <span className="truncate">{cs.title}</span>
        </div>

        {/* Header */}
        <header className="mb-10 space-y-4">
          {cs.tags && (
            <div className="flex gap-2 flex-wrap">
              {cs.tags.split(',').filter(Boolean).map((tag) => (
                <span key={tag} className="text-xs font-medium px-2 py-0.5 rounded-full bg-accent/15 text-accent">
                  {tag.trim()}
                </span>
              ))}
            </div>
          )}
          <h1 className="text-3xl sm:text-4xl font-bold leading-tight">{cs.title}</h1>
          {cs.summary && (
            <p className="text-lg text-novaArc-elements-textSecondary leading-relaxed">{cs.summary}</p>
          )}
          <div className="flex items-center gap-3 text-sm text-novaArc-elements-textSecondary pt-2 border-t border-novaArc-elements-borderColor">
            {cs.author && <span>By <strong className="text-novaArc-elements-textPrimary">{cs.author}</strong></span>}
            <span>{formatDate(cs.published_at)}</span>
          </div>
        </header>

        {/* Content */}
        {cs.content ? (
          <div
            className="prose prose-invert prose-sm sm:prose-base max-w-none
              prose-headings:font-bold prose-headings:text-novaArc-elements-textPrimary
              prose-p:text-novaArc-elements-textSecondary prose-p:leading-relaxed
              prose-a:text-accent prose-a:no-underline hover:prose-a:underline
              prose-code:bg-novaArc-elements-background-depth-3 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded
              prose-strong:text-novaArc-elements-textPrimary
              prose-li:text-novaArc-elements-textSecondary"
            dangerouslySetInnerHTML={{ __html: markdownToHtml(cs.content) }}
          />
        ) : (
          <p className="text-novaArc-elements-textSecondary italic">Content coming soon.</p>
        )}

        {/* Back + CTA */}
        <div className="mt-16 pt-8 border-t border-novaArc-elements-borderColor flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <Link to="/case-studies" className="text-sm text-novaArc-elements-textSecondary hover:text-accent transition-colors">← Back to Case Studies</Link>
          <Link to="/signup" className="px-5 py-2.5 rounded-lg bg-accent text-white text-sm font-semibold hover:bg-accent/90 transition-colors">
            Start building free →
          </Link>
        </div>
      </main>
    </div>
  );
}
