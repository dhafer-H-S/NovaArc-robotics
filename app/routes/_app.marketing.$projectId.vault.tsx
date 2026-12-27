/**
 * _app.marketing.$projectId.vault.tsx — Generated content vault.
 *
 * The per-store library of generated posters and videos, organized by product
 * and campaign. Auto-refreshes while generation jobs are in flight.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, Link, useLoaderData, useNavigation, useRevalidator } from '@remix-run/react';
import { useEffect, useState } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import {
  assertOrgAccess,
  listVaultAssets,
  getJobCounts,
  retryFailedJob,
  deleteVaultAssets,
  deleteAllVaultAssets,
} from '~/lib/marketing/service';
import { classNames } from '~/utils/classNames';
import { CONTENT_TYPE_LABELS } from '~/lib/marketing/types';

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const projectId = params.projectId!;
  let user;

  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }
  await assertOrgAccess(env, projectId, user.id);

  const [assets, jobCounts] = await Promise.all([listVaultAssets(env, projectId), getJobCounts(env, projectId)]);

  return json({
    projectId,
    jobCounts,
    assets: assets.map((a) => ({
      id: a.id,
      url: a.url,
      thumbnailUrl: a.thumbnail_url,
      assetType: a.asset_type,
      saveStatus: a.save_status,
      contentType: a.content_type,
      productTitle: a.product_title,
      campaignName: a.campaign_name,
      createdAt: a.created_at,
      jobId: a.job_id,
      jobStatus: a.job_status,
      jobError: a.job_error,
      qaScore: a.qa_score,
      qaVerdict: a.qa_verdict,
      qaApproach: a.qa_approach,
    })),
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
  await assertOrgAccess(env, projectId, user.id);

  const fd = await request.formData();
  const intent = String(fd.get('intent') ?? 'retry');

  if (intent === 'deleteSelected') {
    const ids = fd.getAll('assetId').map(String).filter(Boolean);

    if (ids.length > 0) {
      await deleteVaultAssets(env, projectId, ids);
    }

    return json({ ok: true, deleted: ids.length });
  }

  if (intent === 'deleteAll') {
    const deleted = await deleteAllVaultAssets(env, projectId);

    return json({ ok: true, deleted });
  }

  const jobId = String(fd.get('jobId') ?? '');

  if (jobId) {
    await retryFailedJob(env, projectId, jobId);
  }

  return json({ ok: true });
}

type VaultAsset = ReturnType<typeof useLoaderData<typeof loader>>['assets'][number];

/** A piece is failed when its render/save failed — show an error + retry, not a spinner. */
function isFailed(a: VaultAsset): boolean {
  return a.saveStatus === 'save_failed' || a.jobStatus === 'failed';
}

/** A piece is still rendering only while its job is genuinely in flight. */
function isRendering(a: VaultAsset): boolean {
  if (isFailed(a)) {
    return false;
  }

  if (a.saveStatus === 'saved') {
    return false;
  }

  // no job row (e.g. legacy/synchronous) -> trust save_status; otherwise trust the job
  return a.jobStatus ? a.jobStatus === 'queued' || a.jobStatus === 'processing' : a.saveStatus !== 'saved';
}

/**
 * Product-authenticity badge (Layer 6). Every shipped piece is guaranteed to
 * feature the real product; the badge shows HOW that was achieved:
 *   - re-approached: img2img drifted and was replaced with a literal composite.
 *   - verified: img2img output passed the vision authenticity check.
 *   - real product: literal placement (exact composite / real video scenes).
 */
function qaBadge(a: VaultAsset): { label: string; title: string; cls: string; icon: string } | null {
  if (a.qaApproach === 'composite_fallback') {
    return {
      label: 'Re-approached',
      title: 'AI drifted from the product, so it was rebuilt from the real product image',
      cls: 'bg-amber-500/85 text-white',
      icon: 'i-ph:arrows-clockwise-bold',
    };
  }

  if (a.qaVerdict === 'pass' && typeof a.qaScore === 'number') {
    return {
      label: `Verified ${a.qaScore}/10`,
      title: 'Generated output verified to feature the real product',
      cls: 'bg-green-500/85 text-white',
      icon: 'i-ph:seal-check-bold',
    };
  }

  if (a.qaVerdict === 'skipped') {
    return {
      label: 'Real product',
      title: 'Built from the real product image — authentic by construction',
      cls: 'bg-green-500/85 text-white',
      icon: 'i-ph:seal-check-bold',
    };
  }

  return null;
}

export default function MarketingVault() {
  const { projectId, assets, jobCounts } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const navigation = useNavigation();
  const inFlight = jobCounts.queued + jobCounts.processing;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState(false);

  const isDeleting =
    navigation.state === 'submitting' && navigation.formData?.get('intent')?.toString().startsWith('delete');

  // reset selection after a successful delete
  useEffect(() => {
    if (navigation.state === 'idle' && selected.size > 0 && assets.every((a) => !selected.has(a.id))) {
      setSelected(new Set());
      setSelectMode(false);
    }
  }, [navigation.state, assets, selected]);

  const shouldPoll = inFlight > 0 || assets.some((a) => isRendering(a));

  useEffect(() => {
    if (!shouldPoll) {
      return undefined;
    }

    const t = setInterval(() => revalidator.revalidate(), 5000);

    return () => clearInterval(t);
  }, [shouldPoll, revalidator]);

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });
  }

  function toggleAll() {
    if (selected.size === assets.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(assets.map((a) => a.id)));
    }
  }

  return (
    <div className="px-6 py-6">
      {/* Toolbar: select mode + bulk actions */}
      {assets.length > 0 && (
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectMode((v) => !v);
                setSelected(new Set());
              }}
              className={classNames(
                'px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
                selectMode
                  ? 'bg-accent text-white'
                  : 'bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary',
              )}
            >
              {selectMode ? 'Cancel' : 'Select'}
            </button>
            {selectMode && (
              <button
                type="button"
                onClick={toggleAll}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
              >
                {selected.size === assets.length ? 'Deselect all' : 'Select all'}
              </button>
            )}
            {!selectMode && (
              <Form action={`/marketing/${projectId}/download`} method="post" reloadDocument>
                <input type="hidden" name="all" value="1" />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg text-xs font-medium bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors inline-flex items-center gap-1"
                >
                  <div className="i-ph:file-zip-bold w-3.5 h-3.5" />
                  Download all (ZIP)
                </button>
              </Form>
            )}
          </div>

          <div className="flex items-center gap-2">
            {selectMode && selected.size > 0 && (
              <>
                <Form action={`/marketing/${projectId}/download`} method="post" reloadDocument>
                  <input type="hidden" name="ids" value={[...selected].join(',')} />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-accent/10 text-accent hover:bg-accent/20 transition-colors inline-flex items-center gap-1"
                  >
                    <div className="i-ph:file-zip-bold w-3.5 h-3.5" />
                    Download {selected.size} (ZIP)
                  </button>
                </Form>
                <Form method="post">
                  <input type="hidden" name="intent" value="deleteSelected" />
                  {[...selected].map((id) => (
                    <input key={id} type="hidden" name="assetId" value={id} />
                  ))}
                  <button
                    type="submit"
                    disabled={isDeleting}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors disabled:opacity-50"
                  >
                    {isDeleting ? 'Deleting…' : `Delete ${selected.size}`}
                  </button>
                </Form>
              </>
            )}
            <Form method="post">
              <input type="hidden" name="intent" value="deleteAll" />
              <button
                type="submit"
                disabled={isDeleting}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors disabled:opacity-50"
                onClick={(e) => {
                  if (!confirm('Delete ALL vault content? This cannot be undone.')) {
                    e.preventDefault();
                  }
                }}
              >
                {isDeleting ? 'Deleting…' : 'Delete all'}
              </button>
            </Form>
          </div>
        </div>
      )}

      {inFlight > 0 && (
        <div className="flex items-center gap-2 text-sm text-novaArc-elements-textSecondary bg-accent/5 border border-accent/20 rounded-lg px-4 py-2.5 mb-5">
          <div className="i-ph:spinner-bold w-4 h-4 text-accent animate-spin" />
          Generating {inFlight} {inFlight === 1 ? 'piece' : 'pieces'} of content…
        </div>
      )}

      {assets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-novaArc-elements-borderColor py-16 text-center">
          <div className="i-ph:images-bold w-12 h-12 mx-auto text-novaArc-elements-textTertiary mb-4" />
          <h2 className="text-lg font-medium text-novaArc-elements-textPrimary">Your vault is empty</h2>
          <p className="text-sm text-novaArc-elements-textSecondary mt-1 mb-6 max-w-md mx-auto">
            Create content from your products and it will appear in this library.
          </p>
          <Link
            to={`/marketing/${projectId}/create`}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors"
          >
            <div className="i-ph:plus-bold w-4 h-4" />
            Create content
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {assets.map((a) => {
            const isVideo = a.assetType === 'video';
            const rendering = isRendering(a);
            const failed = isFailed(a);

            return (
              <div
                key={a.id}
                className={classNames(
                  'rounded-xl border bg-novaArc-elements-background-depth-2 overflow-hidden group',
                  selectMode && selected.has(a.id)
                    ? 'border-accent ring-2 ring-accent/30'
                    : 'border-novaArc-elements-borderColor',
                )}
                onClick={selectMode ? () => toggleSelect(a.id) : undefined}
                role={selectMode ? 'button' : undefined}
              >
                <div className="aspect-square bg-novaArc-elements-background-depth-3 relative flex items-center justify-center overflow-hidden">
                  {selectMode && (
                    <div className="absolute top-2 left-2 z-10">
                      <div
                        className={classNames(
                          'w-5 h-5 rounded border-2 flex items-center justify-center transition-colors',
                          selected.has(a.id) ? 'bg-accent border-accent' : 'bg-black/30 border-white/60',
                        )}
                      >
                        {selected.has(a.id) && <div className="i-ph:check-bold w-3 h-3 text-white" />}
                      </div>
                    </div>
                  )}
                  {rendering ? (
                    <div className="flex flex-col items-center gap-2 text-novaArc-elements-textTertiary">
                      <div className="i-ph:spinner-bold w-6 h-6 animate-spin" />
                      <span className="text-[10px] uppercase tracking-wide">Rendering</span>
                    </div>
                  ) : failed ? (
                    <div className="flex flex-col items-center gap-2 text-center px-3 text-red-400">
                      <div className="i-ph:warning-circle-bold w-7 h-7" />
                      <span className="text-[11px] font-medium">Generation failed</span>
                      {a.jobId && (
                        <Form method="post">
                          <input type="hidden" name="jobId" value={a.jobId} />
                          <button
                            type="submit"
                            className="mt-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-accent text-white text-[11px] font-medium hover:bg-accent/90 transition-colors"
                          >
                            <div className="i-ph:arrow-clockwise-bold w-3 h-3" />
                            Retry
                          </button>
                        </Form>
                      )}
                    </div>
                  ) : isVideo ? (
                    <video
                      src={a.url}
                      poster={a.thumbnailUrl ?? undefined}
                      controls
                      preload="metadata"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <img
                      src={a.thumbnailUrl ?? a.url}
                      alt={a.productTitle ?? 'Generated content'}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                  )}
                  {!selectMode && (
                    <span className="absolute top-2 left-2 text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-black/50 text-white">
                      {(CONTENT_TYPE_LABELS as Record<string, string>)[a.contentType] ?? a.contentType}
                    </span>
                  )}
                  {!rendering && !failed && qaBadge(a) && (
                    <span
                      className={classNames(
                        'absolute top-2 right-2 flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded',
                        qaBadge(a)!.cls,
                      )}
                      title={qaBadge(a)!.title}
                    >
                      <div className={classNames(qaBadge(a)!.icon, 'w-3 h-3')} />
                      {qaBadge(a)!.label}
                    </span>
                  )}
                </div>
                <div className="p-3">
                  <h3 className="text-xs font-medium text-novaArc-elements-textPrimary truncate">
                    {a.productTitle ?? 'Product'}
                  </h3>
                  <div className="flex items-center justify-between mt-1">
                    <span className="text-[10px] text-novaArc-elements-textTertiary truncate">
                      {a.campaignName ?? ''}
                    </span>
                    {!rendering && !failed && (
                      <a
                        href={a.url}
                        download
                        className="text-[11px] font-medium text-accent hover:underline flex items-center gap-1"
                      >
                        <div className="i-ph:download-simple-bold w-3 h-3" />
                        Save
                      </a>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
