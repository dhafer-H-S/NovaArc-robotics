/**
 * /admin/payments — Payment events
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { queryMany } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';

interface PaymentRow {
  id: string;
  user_id: string;
  user_email: string | null;
  provider: string;
  event_type: string;
  amount_cents: number | null;
  currency: string | null;
  status: string;
  created_at: string;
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
    if (r instanceof Response) {
      return r.status === 401
        ? new Response(null, { status: 302, headers: { Location: '/login' } }) as any
        : (r as any);
    }
    throw r;
  }

  const rows = await queryMany<PaymentRow>(
    env.DB,
    `SELECT pe.id, pe.user_id, u.email as user_email,
            pe.provider, pe.event_type, pe.amount_cents, pe.currency, pe.status, pe.created_at
     FROM payment_events pe
     LEFT JOIN users u ON u.id = pe.user_id
     ORDER BY pe.created_at DESC
     LIMIT 200`,
  );

  const totalMrr = rows
    .filter((r) => r.status === 'succeeded' && (r.amount_cents ?? 0) > 0)
    .reduce((sum, r) => sum + (r.amount_cents ?? 0), 0);

  return { payments: rows, totalMrrCents: totalMrr, admin: { email: user.email } };
}

export default function AdminPaymentsPage() {
  const { payments, totalMrrCents, admin } = useLoaderData<typeof loader>();

  const totalMrr = (totalMrrCents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <header className="border-b border-novaArc-elements-borderColor px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <a href="/admin" className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary text-sm">← Admin</a>
          <span className="text-lg font-bold">Payments</span>
        </div>
        <span className="text-sm text-novaArc-elements-textSecondary">{admin.email}</span>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8">
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-8">
          <div className="bg-novaArc-elements-background-depth-2 rounded-lg p-4 border border-novaArc-elements-borderColor">
            <p className="text-novaArc-elements-textSecondary text-sm">Total revenue (shown)</p>
            <p className="text-2xl font-semibold mt-1">{totalMrr}</p>
          </div>
          <div className="bg-novaArc-elements-background-depth-2 rounded-lg p-4 border border-novaArc-elements-borderColor">
            <p className="text-novaArc-elements-textSecondary text-sm">Events shown</p>
            <p className="text-2xl font-semibold mt-1">{payments.length}</p>
          </div>
        </div>

        <div className="bg-novaArc-elements-background-depth-2 rounded-lg overflow-hidden border border-novaArc-elements-borderColor">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-novaArc-elements-borderColor text-novaArc-elements-textSecondary">
                <th className="px-4 py-3 text-left font-medium">User</th>
                <th className="px-4 py-3 text-left font-medium">Provider</th>
                <th className="px-4 py-3 text-left font-medium">Event</th>
                <th className="px-4 py-3 text-right font-medium">Amount</th>
                <th className="px-4 py-3 text-left font-medium">Status</th>
                <th className="px-4 py-3 text-left font-medium">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-novaArc-elements-borderColor/50">
              {payments.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-novaArc-elements-textSecondary">
                    No payment events yet.
                  </td>
                </tr>
              )}
              {payments.map((p: PaymentRow) => (
                <tr key={p.id} className="hover:bg-novaArc-elements-background-depth-3 transition-colors">
                  <td className="px-4 py-3 text-xs font-mono">{p.user_email ?? p.user_id.slice(0, 12) + '…'}</td>
                  <td className="px-4 py-3 text-xs text-novaArc-elements-textSecondary">{p.provider}</td>
                  <td className="px-4 py-3 text-xs font-mono">{p.event_type}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-xs">
                    {p.amount_cents != null
                      ? ((p.amount_cents / 100).toLocaleString('en-US', { style: 'currency', currency: p.currency ?? 'USD' }))
                      : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs ${p.status === 'succeeded' ? 'bg-green-500/20 text-green-400' : p.status === 'failed' ? 'bg-red-500/20 text-red-400' : 'bg-yellow-500/20 text-yellow-400'}`}>
                      {p.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-novaArc-elements-textSecondary">
                    {new Date(p.created_at).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
    </div>
  );
}
