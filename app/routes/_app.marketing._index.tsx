/**
 * _app.marketing._index.tsx — Marketing Org hub (/marketing)
 *
 * Lists the user's connected stores (marketing orgs) and provides the entry
 * point to connect a new store.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { listMarketingOrgs } from '~/lib/marketing/service';
import type { IngestStatus } from '~/lib/marketing/types';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  let user;

  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }

  const orgs = await listMarketingOrgs(env, user.id);

  return json({
    orgs: orgs.map((o) => ({
      projectId: o.project_id,
      title: o.title ?? o.store_name ?? o.store_domain ?? 'Store',
      storeDomain: o.store_domain,
      ingestStatus: o.ingest_status,
      productsCount: o.products_count,
      lastScrapedAt: o.last_scraped_at,
    })),
  });
}

const STATUS_META: Record<IngestStatus, { label: string; cls: string }> = {
  pending: { label: 'Queued', cls: 'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary' },
  scraping: { label: 'Analyzing store…', cls: 'bg-accent/15 text-accent' },
  ready: { label: 'Ready', cls: 'bg-green-500/15 text-green-400' },
  failed: { label: 'Failed', cls: 'bg-red-500/15 text-red-400' },
};

export default function MarketingHub() {
  const { orgs } = useLoaderData<typeof loader>();

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 px-6 py-10">
      <div className="max-w-5xl mx-auto">
        <div className="flex items-start justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-semibold text-novaArc-elements-textPrimary flex items-center gap-2">
              <div className="i-ph:megaphone-bold w-6 h-6 text-accent" />
              Marketing Org
            </h1>
            <p className="text-sm text-novaArc-elements-textSecondary mt-1 max-w-xl">
              Connect your store once. NovaArc studies your products and brand, then autonomously creates on-brand
              posters and videos — and keeps making more as you add products.
            </p>
          </div>
          <Link
            to="/marketing/new"
            className="flex-shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors"
          >
            <div className="i-ph:plus-bold w-4 h-4" />
            Connect a store
          </Link>
        </div>

        {orgs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-novaArc-elements-borderColor py-16 px-6 text-center">
            <div className="i-ph:storefront-bold w-12 h-12 mx-auto text-novaArc-elements-textTertiary mb-4" />
            <h2 className="text-lg font-medium text-novaArc-elements-textPrimary">No stores connected yet</h2>
            <p className="text-sm text-novaArc-elements-textSecondary mt-1 mb-6 max-w-md mx-auto">
              Paste your Shopify store link and NovaArc will scan your catalogue, learn your brand, and start generating
              marketing content for every product.
            </p>
            <Link
              to="/marketing/new"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors"
            >
              <div className="i-ph:link-bold w-4 h-4" />
              Connect your first store
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {orgs.map((org) => {
              const status = STATUS_META[org.ingestStatus];
              return (
                <Link
                  key={org.projectId}
                  to={`/marketing/${org.projectId}`}
                  className="group rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5 hover:border-accent/50 transition-colors"
                >
                  <div className="flex items-center justify-between mb-3">
                    <div className="i-ph:storefront-bold w-8 h-8 text-accent" />
                    <span
                      className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full ${status.cls}`}
                    >
                      {status.label}
                    </span>
                  </div>
                  <h3 className="text-base font-semibold text-novaArc-elements-textPrimary truncate">{org.title}</h3>
                  <p className="text-xs text-novaArc-elements-textSecondary truncate mt-0.5">
                    {org.storeDomain ?? '—'}
                  </p>
                  <p className="text-xs text-novaArc-elements-textTertiary mt-3">
                    {org.ingestStatus === 'ready' ? `${org.productsCount} products` : 'Setting up…'}
                  </p>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
