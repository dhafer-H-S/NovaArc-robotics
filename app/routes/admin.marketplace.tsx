/**
 * /admin/marketplace — Marketplace listing approval page
 * Lists pending, approved, and rejected submissions. Admins can approve or reject.
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, useLoaderData, useFetcher } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { queryMany } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';
import { useState } from 'react';

interface Listing {
  id: string;
  name: string;
  description: string;
  category: string;
  tags: string;
  icon_url: string | null;
  demo_url: string | null;
  status: string;
  reject_reason: string | null;
  approved_at: string | null;
  created_at: string;
  submitter_email: string;
  submitter_display: string | null;
  project_name: string | null;
}

interface LoaderData {
  listings: Listing[];
  statusFilter: string;
  admin: { email: string };
}

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await requireAdmin(user, env.DB, requestId, ip);
  } catch (r) {
    if (r instanceof Response) {
      return r.status === 401
        ? new Response(null, { status: 302, headers: { Location: '/login' } }) as any
        : (r as any);
    }
    throw r;
  }

  const url = new URL(request.url);
  const statusFilter = url.searchParams.get('status') ?? 'pending';

  const listings = await queryMany<Listing>(env.DB,
    `SELECT ml.id, ml.name, ml.description, ml.category, ml.tags,
            ml.icon_url, ml.demo_url, ml.status, ml.reject_reason, ml.approved_at,
            ml.created_at,
            u.email as submitter_email,
            u.display_name as submitter_display,
            p.title as project_name
     FROM marketplace_listings ml
     JOIN users u ON ml.user_id = u.id
     LEFT JOIN projects p ON ml.project_id = p.id
     WHERE ml.status = ?
     ORDER BY ml.created_at DESC`,
    statusFilter,
  );

  return { listings, statusFilter, admin: { email: user.email } };
}

// ── Component ─────────────────────────────────────────────────────────────────

const STATUS_TABS = [
  { label: 'Pending', value: 'pending' },
  { label: 'Approved', value: 'approved' },
  { label: 'Rejected', value: 'rejected' },
];

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function AdminMarketplacePage() {
  const { listings, statusFilter, admin } = useLoaderData<LoaderData>();
  const fetcher = useFetcher<{ ok: boolean; error?: string; status?: string }>();
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  function handleApprove(id: string) {
    fetcher.submit(JSON.stringify({ intent: 'approve' }), {
      method: 'POST',
      action: `/api/admin/marketplace/${id}`,
      encType: 'application/json',
    });
  }

  function openRejectDialog(id: string) {
    setRejectId(id);
    setRejectReason('');
  }

  function handleRejectConfirm() {
    if (!rejectId) return;
    fetcher.submit(JSON.stringify({ intent: 'reject', reason: rejectReason.trim() || 'Does not meet guidelines.' }), {
      method: 'POST',
      action: `/api/admin/marketplace/${rejectId}`,
      encType: 'application/json',
    });
    setRejectId(null);
    setRejectReason('');
  }

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      {/* Header */}
      <header className="border-b border-novaArc-elements-borderColor px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm">
          <Link to="/admin" className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors">
            ← Admin
          </Link>
          <span className="text-novaArc-elements-textSecondary">/</span>
          <span>Marketplace</span>
        </div>
        <span className="text-novaArc-elements-textSecondary text-sm">{admin.email}</span>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold mb-1">Marketplace Submissions</h1>
          <p className="text-novaArc-elements-textSecondary text-sm">Review and approve or reject marketplace listings.</p>
        </div>

        {/* Status tab filter */}
        <div className="flex gap-2 mb-6">
          {STATUS_TABS.map((tab) => (
            <a
              key={tab.value}
              href={`/admin/marketplace?status=${tab.value}`}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                statusFilter === tab.value
                  ? 'bg-accent text-white'
                  : 'bg-novaArc-elements-background-depth-2 text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary border border-novaArc-elements-borderColor'
              }`}
            >
              {tab.label}
            </a>
          ))}
        </div>

        {/* Error from fetcher */}
        {fetcher.data?.error && (
          <div className="mb-4 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
            {fetcher.data.error}
          </div>
        )}

        {/* Listings */}
        {listings.length === 0 ? (
          <div className="text-center py-16 text-novaArc-elements-textSecondary">
            <p className="text-4xl mb-3">🛒</p>
            <p className="text-lg font-medium">No {statusFilter} submissions</p>
            <p className="text-sm mt-1">Check back when new listings are submitted.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {listings.map((listing) => (
              <div
                key={listing.id}
                className="bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-xl p-5"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      <h3 className="font-semibold truncate">{listing.name}</h3>
                      <span className="text-xs bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor rounded px-2 py-0.5 capitalize">
                        {listing.category}
                      </span>
                    </div>
                    <p className="text-sm text-novaArc-elements-textSecondary mb-3 line-clamp-2">
                      {listing.description}
                    </p>
                    <div className="flex flex-wrap gap-3 text-xs text-novaArc-elements-textSecondary">
                      <span>By <strong className="text-novaArc-elements-textPrimary">{listing.submitter_display ?? listing.submitter_email}</strong></span>
                      <span>{listing.submitter_email}</span>
                      {listing.project_name && <span>Project: {listing.project_name}</span>}
                      <span>Submitted {formatDate(listing.created_at)}</span>
                      {listing.tags && (
                        <span>Tags: {listing.tags}</span>
                      )}
                      {listing.demo_url && (
                        <a
                          href={listing.demo_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-accent hover:underline"
                        >
                          Demo →
                        </a>
                      )}
                    </div>
                    {listing.reject_reason && (
                      <p className="mt-2 text-xs text-red-400">
                        Reject reason: {listing.reject_reason}
                      </p>
                    )}
                    {listing.approved_at && (
                      <p className="mt-2 text-xs text-green-400">
                        Approved {formatDate(listing.approved_at)}
                      </p>
                    )}
                  </div>

                  {/* Actions — only for pending */}
                  {listing.status === 'pending' && (
                    <div className="flex gap-2 shrink-0">
                      <button
                        onClick={() => handleApprove(listing.id)}
                        disabled={fetcher.state !== 'idle'}
                        className="px-3 py-1.5 bg-green-600 hover:bg-green-500 disabled:opacity-50 text-white text-sm rounded-lg transition-colors"
                      >
                        Approve
                      </button>
                      <button
                        onClick={() => openRejectDialog(listing.id)}
                        disabled={fetcher.state !== 'idle'}
                        className="px-3 py-1.5 bg-red-700 hover:bg-red-600 disabled:opacity-50 text-white text-sm rounded-lg transition-colors"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Reject dialog */}
      {rejectId && (
        <div
          className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setRejectId(null); }}
        >
          <div className="bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-xl p-6 w-full max-w-md">
            <h2 className="text-lg font-semibold mb-3">Reject Listing</h2>
            <p className="text-sm text-novaArc-elements-textSecondary mb-4">
              Optionally provide a reason. The submitter will see this.
            </p>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Does not meet marketplace guidelines…"
              rows={3}
              className="w-full bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm resize-none focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <div className="flex gap-2 mt-4 justify-end">
              <button
                onClick={() => setRejectId(null)}
                className="px-4 py-2 text-sm rounded-lg border border-novaArc-elements-borderColor hover:bg-novaArc-elements-background-depth-3 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleRejectConfirm}
                className="px-4 py-2 text-sm rounded-lg bg-red-700 hover:bg-red-600 text-white transition-colors"
              >
                Confirm Reject
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
