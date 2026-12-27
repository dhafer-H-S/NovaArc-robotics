/**
 * marketplace.tsx — Public marketplace listing (route: /marketplace)
 *
 * Shows approved marketplace_listings with filtering by category.
 */
import type { LoaderFunctionArgs, MetaFunction } from '@remix-run/cloudflare';
import { Link, useLoaderData, useSearchParams } from '@remix-run/react';
import { useState } from 'react';
import { queryMany } from '~/lib/db/client';
import { MarketingNav } from '~/components/marketing/MarketingNav';

export const meta: MetaFunction = () => [
  { title: 'Marketplace | NovaArc' },
  { name: 'description', content: 'Discover apps, tools, and templates built by the NovaArc community.' },
  { property: 'og:title', content: 'NovaArc Marketplace' },
  { property: 'og:description', content: 'Community-built apps, tools, and templates ready to use or remix.' },
];

const CATEGORIES = [
  { value: '', label: 'All' },
  { value: 'app', label: 'Apps' },
  { value: 'tool', label: 'Tools' },
  { value: 'template', label: 'Templates' },
  { value: 'plugin', label: 'Plugins' },
  { value: 'other', label: 'Other' },
];

interface Listing {
  id: string;
  project_id: string;
  name: string;
  description: string;
  category: string;
  tags: string;
  icon_url: string | null;
  demo_url: string | null;
  approved_at: string | null;
  submitter_display: string | null;
}

interface LoaderData {
  listings: Listing[];
  category: string;
}

export async function loader({ request, context }: LoaderFunctionArgs): Promise<LoaderData> {
  const env = context.cloudflare.env;
  const url = new URL(request.url);
  const category = url.searchParams.get('category') ?? '';

  let listings: Listing[] = [];
  try {
    const catWhere = category ? `AND ml.category = ?` : '';
    const params: (string | number)[] = category ? [category] : [];
    listings = await queryMany<Listing>(
      env.DB,
      `SELECT ml.id, ml.project_id, ml.name, ml.description, ml.category, ml.tags,
              ml.icon_url, ml.demo_url, ml.approved_at,
              u.display_name as submitter_display
       FROM marketplace_listings ml
       LEFT JOIN users u ON u.id = ml.user_id
       WHERE ml.status = 'approved' ${catWhere}
       ORDER BY ml.approved_at DESC
       LIMIT 100`,
      ...params,
    );
  } catch { /* Table not yet available */ }

  return { listings, category };
}

function formatDate(iso: string | null): string {
  if (!iso) return '';
  try { return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }); }
  catch { return iso.slice(0, 10); }
}

const CAT_ICONS: Record<string, string> = {
  app: '📱', tool: '🛠️', template: '📋', plugin: '🔌', other: '✨',
};

export default function MarketplacePage() {
  const { listings, category } = useLoaderData<typeof loader>() as LoaderData;
  const [, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState('');

  const filtered = search
    ? listings.filter(
        (l) =>
          l.name.toLowerCase().includes(search.toLowerCase()) ||
          l.description.toLowerCase().includes(search.toLowerCase()) ||
          l.tags.toLowerCase().includes(search.toLowerCase()),
      )
    : listings;

  const handleCategoryChange = (cat: string) => {
    setSearchParams(cat ? { category: cat } : {});
  };

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <MarketingNav />

      {/* Hero */}
      <section className="pt-32 pb-12 px-6 text-center max-w-3xl mx-auto">
        <h1 className="text-4xl sm:text-5xl font-bold mb-4">Marketplace</h1>
        <p className="text-lg text-novaArc-elements-textSecondary mb-8">
          Discover apps, tools, and templates built by the community.
        </p>
        {/* Search */}
        <div className="relative max-w-md mx-auto">
          <div className="absolute inset-y-0 left-3 flex items-center pointer-events-none">
            <div className="i-ph:magnifying-glass text-novaArc-elements-textSecondary" />
          </div>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search apps and tools…"
            className="w-full pl-9 pr-4 py-3 rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-accent/60 transition-colors"
          />
        </div>
      </section>

      <main className="max-w-6xl mx-auto px-6 pb-24">
        {/* Category filter */}
        <div className="flex items-center gap-2 mb-8 flex-wrap">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.value}
              onClick={() => handleCategoryChange(cat.value)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors border ${
                category === cat.value
                  ? 'bg-accent text-white border-accent'
                  : 'border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-background-depth-2'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="text-center py-20 space-y-4">
            <div className="text-5xl">🛍️</div>
            <h2 className="text-xl font-semibold">
              {search || category ? 'No results found' : 'No listings yet'}
            </h2>
            <p className="text-novaArc-elements-textSecondary">
              {search || category
                ? 'Try a different search or category.'
                : 'Be the first to submit your app to the marketplace!'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {filtered.map((listing) => (
              <div
                key={listing.id}
                className="group rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 hover:border-accent/40 transition-colors flex flex-col overflow-hidden"
              >
                {/* Card header */}
                <div className="h-20 flex items-center px-5 border-b border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3">
                  {listing.icon_url ? (
                    <img
                      src={listing.icon_url}
                      alt={`${listing.name} icon`}
                      className="w-10 h-10 rounded-lg object-cover"
                      onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                    />
                  ) : (
                    <span className="text-3xl">{CAT_ICONS[listing.category] ?? '✨'}</span>
                  )}
                </div>

                {/* Card body */}
                <div className="p-5 flex flex-col flex-1">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-xs px-2 py-0.5 rounded-full bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary capitalize">
                      {listing.category}
                    </span>
                  </div>
                  <h3 className="font-semibold mb-1.5 group-hover:text-accent transition-colors">{listing.name}</h3>
                  <p className="text-sm text-novaArc-elements-textSecondary line-clamp-3 flex-1">{listing.description}</p>

                  {listing.tags && (
                    <div className="flex gap-1 mt-3 flex-wrap">
                      {listing.tags.split(',').filter(Boolean).slice(0, 3).map((tag) => (
                        <span key={tag} className="text-xs text-novaArc-elements-textSecondary">#{tag.trim()}</span>
                      ))}
                    </div>
                  )}

                  <div className="mt-4 pt-3 border-t border-novaArc-elements-borderColor flex items-center justify-between">
                    {listing.submitter_display && (
                      <span className="text-xs text-novaArc-elements-textSecondary">by {listing.submitter_display}</span>
                    )}
                    {listing.demo_url && (
                      <a
                        href={listing.demo_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-medium text-accent hover:underline ml-auto"
                        onClick={(e) => e.stopPropagation()}
                      >
                        Live demo ↗
                      </a>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Submit CTA */}
      <section className="border-t border-novaArc-elements-borderColor py-16 px-6 text-center">
        <h2 className="text-2xl font-bold mb-3">Built something great?</h2>
        <p className="text-novaArc-elements-textSecondary mb-6">Submit your app to the marketplace and reach thousands of builders.</p>
        <Link to="/signup" className="px-6 py-3 rounded-xl bg-accent text-white font-semibold hover:bg-accent/90 transition-colors">
          Get started free →
        </Link>
      </section>
    </div>
  );
}
