/**
 * Admin — Payment events + revenue summary
 *
 * GET /api/v1/admin/payments          — list all payment events (paginated)
 * GET /api/v1/admin/payments?view=summary — MRR, plan breakdown
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany, queryOne, errorResponse } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';

interface PaymentRow {
  id: string;
  user_id: string;
  provider: string;
  amount_cents: number;
  currency: string;
  status: string;
  description: string | null;
  created_at: string;
}

interface PlanSummaryRow {
  tier: string;
  count: number;
  total_quota: number;
}

interface MrrRow {
  mrr_cents: number;
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await requireAdmin(user, env.DB, requestId, ip);
  } catch (r) {
    return r as Response;
  }

  const url = new URL(request.url);
  const view = url.searchParams.get('view');

  if (view === 'summary') {
    const [planBreakdown, mrr] = await Promise.all([
      queryMany<PlanSummaryRow>(
        env.DB,
        `SELECT tier, COUNT(*) as count, SUM(monthly_token_quota) as total_quota
         FROM subscriptions WHERE status = 'active' GROUP BY tier`,
      ),
      queryOne<MrrRow>(
        env.DB,
        `SELECT SUM(amount_cents) as mrr_cents FROM payment_events
         WHERE status = 'succeeded' AND created_at >= datetime('now', '-30 days')`,
      ),
    ]);

    return new Response(
      JSON.stringify({
        mrrCents: mrr?.mrr_cents ?? 0,
        plans: planBreakdown.map((p) => ({
          tier: p.tier, userCount: p.count, totalTokenQuota: p.total_quota,
        })),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // Default: paginated list
  const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '50', 10), 200);
  const cursor = url.searchParams.get('cursor');
  const decodedCursor = cursor ? atob(cursor) : null;

  const rows = await queryMany<PaymentRow>(
    env.DB,
    `SELECT id, user_id, provider, amount_cents, currency, status, description, created_at
     FROM payment_events WHERE (? IS NULL OR id < ?)
     ORDER BY created_at DESC LIMIT ?`,
    decodedCursor, decodedCursor, limit + 1,
  );

  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();
  const nextCursor = hasMore && rows.length > 0 ? btoa(rows[rows.length - 1].id) : null;

  return new Response(
    JSON.stringify({
      items: rows.map((r) => ({
        id: r.id, userId: r.user_id, provider: r.provider,
        amountCents: r.amount_cents, currency: r.currency, status: r.status,
        description: r.description, createdAt: r.created_at,
      })),
      pageInfo: { nextCursor },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
