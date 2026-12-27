/**
 * case-studies.tsx — Public case studies listing (route: /case-studies)
 *
 * Shows published cms_articles of type 'case-studies'.
 */
import type { LoaderFunctionArgs, MetaFunction } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { queryMany } from '~/lib/db/client';
import { MarketingNav } from '~/components/marketing/MarketingNav';

export const meta: MetaFunction = () => [
  { title: 'Case Studies | NovaArc' },
  { name: 'description', content: 'See how teams use NovaArc to ship faster and build smarter.' },
  { property: 'og:title', content: 'NovaArc Case Studies' },
  { property: 'og:description', content: 'Real stories from teams that built with NovaArc.' },
];

interface CaseStudy {
  id: string;
  title: string;
  slug: string;
  summary: string;
  author: string;
  tags: string;
  published_at: string | null;
}

interface LoaderData { caseStudies: CaseStudy[]; }

export async function loader({ context }: LoaderFunctionArgs): Promise<LoaderData> {
  const env = context.cloudflare.env;
  let caseStudies: CaseStudy[] = [];
  try {
    caseStudies = await queryMany<CaseStudy>(
      env.DB,
      `SELECT id, title, slug, summary, author, tags, published_at
       FROM cms_articles
       WHERE type = 'case-studies' AND status = 'published'
       ORDER BY display_order DESC, published_at DESC
       LIMIT 50`,
    );
  } catch { /* Table not yet available */ }
  return { caseStudies };
}

function formatDate(iso: string | null): string {
  if (!iso) return '';
  try { return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }); }
  catch { return iso.slice(0, 10); }
}

const INDUSTRY_ICON: Record<string, string> = {
  fintech: '💳', saas: '☁️', ecommerce: '🛍️', healthcare: '🏥',
  enterprise: '🏢', startup: '🚀', agency: '🎨', education: '🎓',
};
function iconForTags(tags: string): string {
  for (const tag of tags.split(',')) {
    const key = tag.trim().toLowerCase();
    if (INDUSTRY_ICON[key]) return INDUSTRY_ICON[key];
  }
  return '🏆';
}

export default function CaseStudiesPage() {
  const { caseStudies } = useLoaderData<typeof loader>() as LoaderData;

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      {/* Hero */}
      <section className="pt-32 pb-16 px-6 text-center max-w-3xl mx-auto">
        <h1 className="text-4xl sm:text-5xl font-bold mb-4">Customer Stories</h1>
        <p className="text-lg text-novaArc-elements-textSecondary">
          See how teams across industries use NovaArc to build and ship faster.
        </p>
      </section>

      <main className="max-w-5xl mx-auto px-6 pb-24">
        {caseStudies.length === 0 ? (
          <div className="text-center py-20 space-y-4">
            <div className="text-5xl">🏆</div>
            <h2 className="text-xl font-semibold">Stories coming soon</h2>
            <p className="text-novaArc-elements-textSecondary">We're collecting stories from our best builders.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {caseStudies.map((cs) => (
              <Link
                key={cs.id}
                to={`/case-studies/${cs.slug}`}
                className="group block rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 hover:border-accent/40 transition-colors overflow-hidden"
              >
                {/* Card icon header */}
                <div className="h-24 flex items-center justify-center bg-gradient-to-br from-accent/10 to-accent/5 border-b border-novaArc-elements-borderColor text-4xl">
                  {iconForTags(cs.tags)}
                </div>
                <div className="p-5">
                  <div className="flex items-center gap-2 mb-2 flex-wrap">
                    {cs.tags.split(',').filter(Boolean).slice(0, 2).map((tag) => (
                      <span key={tag} className="text-xs px-2 py-0.5 rounded-full bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary">
                        {tag.trim()}
                      </span>
                    ))}
                  </div>
                  <h3 className="font-semibold mb-2 group-hover:text-accent transition-colors line-clamp-2">{cs.title}</h3>
                  {cs.summary && (
                    <p className="text-sm text-novaArc-elements-textSecondary line-clamp-3">{cs.summary}</p>
                  )}
                  <div className="flex items-center justify-between mt-4 text-xs text-novaArc-elements-textSecondary">
                    {cs.author && <span>{cs.author}</span>}
                    <span>{formatDate(cs.published_at)}</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </main>

      {/* Social proof CTA */}
      <section className="border-t border-novaArc-elements-borderColor py-20 px-6 text-center">
        <h2 className="text-2xl font-bold mb-3">Ready to write your own story?</h2>
        <p className="text-novaArc-elements-textSecondary mb-6">Join thousands of builders shipping with NovaArc.</p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <Link to="/signup" className="px-6 py-3 rounded-xl bg-accent text-white font-semibold hover:bg-accent/90 transition-colors">
            Start for free →
          </Link>
          <Link to="/enterprise" className="px-6 py-3 rounded-xl border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-background-depth-2 transition-colors">
            Talk to sales
          </Link>
        </div>
      </section>
    </div>
  );
}
