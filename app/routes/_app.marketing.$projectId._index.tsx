/**
 * _app.marketing.$projectId._index.tsx — Org overview.
 *
 * Shows ingest status (auto-refreshing while scraping), product/category counts,
 * extracted Brand DNA, generation job stats, and a re-scan action.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, Link, useLoaderData, useRevalidator } from '@remix-run/react';
import { useEffect } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { assertOrgAccess, getBrand, getJobCounts, triggerIngest } from '~/lib/marketing/service';
import type { IngestStatus } from '~/lib/marketing/types';

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.projectId!;
  let user;

  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }

  const org = await assertOrgAccess(env, projectId, user.id);
  const [brand, jobCounts] = await Promise.all([getBrand(env, projectId), getJobCounts(env, projectId)]);

  return json({
    org: {
      projectId: org.project_id,
      storeUrl: org.store_url,
      ingestStatus: org.ingest_status,
      ingestError: org.ingest_error,
      productsCount: org.products_count,
      categoriesCount: org.categories_count,
      lastScrapedAt: org.last_scraped_at,
    },
    brand: brand
      ? {
          primaryColor: brand.primary_color,
          secondaryColor: brand.secondary_color,
          accentColor: brand.accent_color,
          backgroundColor: brand.background_color,

          // prefer the R2-stored logo (stable) when present; fall back to the scraped url
          logoUrl: brand.logo_storage_key ? `/marketing/${projectId}/logo` : brand.logo_url,
          tone: brand.tone,
          typographyStyle: brand.typography_style,
          visualStyle: brand.visual_style,
          targetDemographic: brand.target_demographic,
          logoType: brand.logo_type,
          logoDescription: brand.logo_description,
          logoColors: brand.logo_colors_json
            ? (JSON.parse(brand.logo_colors_json) as string[]).filter((c) => typeof c === 'string')
            : [],
        }
      : null,
    jobCounts,
  });
}

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.projectId!;
  let user;

  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }

  const org = await assertOrgAccess(env, projectId, user.id);
  await triggerIngest(env, projectId, user.id, org.store_url, true);

  return json({ ok: true });
}

const STATUS_TEXT: Record<IngestStatus, string> = {
  pending: 'Queued for analysis…',
  scraping: 'Analyzing your store…',
  ready: 'Store analyzed',
  failed: 'Analysis failed',
};

function ColorSwatch({ hex, label }: { hex: string | null; label: string }) {
  if (!hex) {
    return null;
  }

  return (
    <div className="flex items-center gap-2">
      <span
        className="w-6 h-6 rounded-md border border-novaArc-elements-borderColor"
        style={{ backgroundColor: hex }}
      />
      <div className="text-xs">
        <div className="text-novaArc-elements-textSecondary">{label}</div>
        <div className="text-novaArc-elements-textTertiary uppercase">{hex}</div>
      </div>
    </div>
  );
}

export default function MarketingOverview() {
  const { org, brand, jobCounts } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const isWorking = org.ingestStatus === 'pending' || org.ingestStatus === 'scraping';

  // auto-refresh while the store is being analyzed
  useEffect(() => {
    if (!isWorking) {
      return undefined;
    }

    const t = setInterval(() => revalidator.revalidate(), 4000);

    return () => clearInterval(t);
  }, [isWorking, revalidator]);

  return (
    <div className="px-6 py-6 max-w-4xl">
      {/* Status banner */}
      <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5 mb-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {isWorking ? (
              <div className="i-ph:spinner-bold w-5 h-5 text-accent animate-spin" />
            ) : org.ingestStatus === 'ready' ? (
              <div className="i-ph:check-circle-bold w-5 h-5 text-green-400" />
            ) : (
              <div className="i-ph:warning-circle-bold w-5 h-5 text-red-400" />
            )}
            <div>
              <div className="text-sm font-medium text-novaArc-elements-textPrimary">
                {STATUS_TEXT[org.ingestStatus]}
              </div>
              {org.ingestStatus === 'failed' && org.ingestError && (
                <div className="text-xs text-red-400 mt-0.5">{org.ingestError}</div>
              )}
            </div>
          </div>
          {!isWorking && (
            <Form method="post">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-xs font-medium text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:border-accent/50 transition-colors"
              >
                <div className="i-ph:arrows-clockwise-bold w-3.5 h-3.5" />
                Re-scan store
              </button>
            </Form>
          )}
        </div>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-5">
        <StatCard label="Products" value={org.productsCount} icon="i-ph:package-bold" />
        <StatCard label="Categories" value={org.categoriesCount} icon="i-ph:squares-four-bold" />
        <StatCard label="In progress" value={jobCounts.queued + jobCounts.processing} icon="i-ph:hourglass-bold" />
        <StatCard label="Generated" value={jobCounts.completed} icon="i-ph:images-bold" />
      </div>

      {/* Brand DNA */}
      <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5 mb-5">
        <h2 className="text-sm font-semibold text-novaArc-elements-textPrimary mb-4 flex items-center gap-2">
          <div className="i-ph:palette-bold w-4 h-4 text-accent" />
          Brand DNA
        </h2>
        {brand ? (
          <div className="space-y-4">
            {/* Logo + its analysis */}
            {brand.logoUrl && (
              <div className="flex items-start gap-4 pb-4 border-b border-novaArc-elements-borderColor">
                <div className="flex-shrink-0 w-20 h-20 rounded-lg border border-novaArc-elements-borderColor bg-[conic-gradient(#0000_90deg,#80808022_0)_0_0/16px_16px] flex items-center justify-center overflow-hidden p-2">
                  <img src={brand.logoUrl} alt="Store logo" className="max-w-full max-h-full object-contain" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-novaArc-elements-textSecondary mb-1">Logo</div>
                  {brand.logoDescription && (
                    <p className="text-xs text-novaArc-elements-textPrimary mb-2">{brand.logoDescription}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {brand.logoType && <Tag>{brand.logoType}</Tag>}
                    {brand.logoColors.map((hex) => (
                      <span key={hex} className="flex items-center gap-1">
                        <span
                          className="w-3.5 h-3.5 rounded border border-novaArc-elements-borderColor"
                          style={{ backgroundColor: hex }}
                        />
                        <span className="text-[10px] text-novaArc-elements-textTertiary uppercase">{hex}</span>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-4">
              <ColorSwatch hex={brand.primaryColor} label="Primary" />
              <ColorSwatch hex={brand.secondaryColor} label="Secondary" />
              <ColorSwatch hex={brand.accentColor} label="Accent" />
              <ColorSwatch hex={brand.backgroundColor} label="Background" />
            </div>
            <div className="flex flex-wrap gap-2">
              {brand.tone && <Tag>Tone: {brand.tone}</Tag>}
              {brand.visualStyle && <Tag>Style: {brand.visualStyle}</Tag>}
              {brand.typographyStyle && <Tag>Type: {brand.typographyStyle}</Tag>}
              {brand.targetDemographic && <Tag>Audience: {brand.targetDemographic}</Tag>}
            </div>
          </div>
        ) : (
          <p className="text-sm text-novaArc-elements-textTertiary">
            {isWorking ? 'Reading your brand…' : 'No brand details extracted yet.'}
          </p>
        )}
      </div>

      {/* Next step */}
      {org.ingestStatus === 'ready' && (
        <div className="rounded-xl border border-accent/30 bg-accent/5 p-5 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-novaArc-elements-textPrimary">Ready to create content</h3>
            <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">
              Pick a product, choose its media and prompt, and generate posters or videos.
            </p>
          </div>
          <Link
            to={`/marketing/${org.projectId}/create`}
            className="flex-shrink-0 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors"
          >
            <div className="i-ph:plus-bold w-4 h-4" />
            Create content
          </Link>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, icon }: { label: string; value: number; icon: string }) {
  return (
    <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-4">
      <div className={`${icon} w-5 h-5 text-novaArc-elements-textTertiary mb-2`} />
      <div className="text-2xl font-semibold text-novaArc-elements-textPrimary">{value}</div>
      <div className="text-xs text-novaArc-elements-textSecondary">{label}</div>
    </div>
  );
}

function Tag({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-xs px-2.5 py-1 rounded-full bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary capitalize">
      {children}
    </span>
  );
}
