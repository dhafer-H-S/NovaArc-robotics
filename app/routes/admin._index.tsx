/**
 * /admin  — Super Admin Dashboard UI
 *
 * Protected by requireAdmin — redirects to login if not authenticated.
 * Displays:
 * - User count + plan breakdown
 * - Recent payment events (MRR)
 * - Latest audit activity
 * - Quick links to user management, demo accounts
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { queryMany, queryOne } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';

interface LoaderData {
  admin: { id: string; email: string; displayName: string };
  stats: {
    totalUsers: number;
    activeUsers: number;
    demoUsers: number;
    mrrCents: number;
    planBreakdown: { tier: string; count: number }[];
  };
  recentActivity: { action: string; actorUserId: string | null; createdAt: string }[];
}

export async function loader({ request, context }: LoaderFunctionArgs): Promise<Response | LoaderData> {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await requireAdmin(user, env.DB, requestId, ip);
  } catch (r) {
    if (r instanceof Response) {
      if (r.status === 401) {
        return new Response(null, { status: 302, headers: { Location: '/login' } }) as any;
      }
      return r as any;
    }
    throw r;
  }

  const [totalUsersRow, activeUsersRow, demoUsersRow, mrrRow, planRows, recentAudit] = await Promise.all([
    queryOne<{ count: number }>(env.DB, `SELECT COUNT(*) as count FROM users`),
    queryOne<{ count: number }>(env.DB, `SELECT COUNT(*) as count FROM users WHERE status = 'active' AND account_type != 'demo'`),
    queryOne<{ count: number }>(env.DB, `SELECT COUNT(*) as count FROM users WHERE account_type = 'demo'`),
    queryOne<{ mrr: number }>(
      env.DB,
      `SELECT SUM(amount_cents) as mrr FROM payment_events WHERE status = 'succeeded' AND created_at >= datetime('now', '-30 days')`,
    ),
    queryMany<{ tier: string; count: number }>(
      env.DB,
      `SELECT tier, COUNT(*) as count FROM subscriptions WHERE status = 'active' GROUP BY tier`,
    ),
    queryMany<{ action: string; actor_user_id: string | null; created_at: string }>(
      env.DB,
      `SELECT action, actor_user_id, created_at FROM audit_events ORDER BY created_at DESC LIMIT 10`,
    ),
  ]);

  return {
    admin: { id: user.id, email: user.email, displayName: user.displayName },
    stats: {
      totalUsers: totalUsersRow?.count ?? 0,
      activeUsers: activeUsersRow?.count ?? 0,
      demoUsers: demoUsersRow?.count ?? 0,
      mrrCents: mrrRow?.mrr ?? 0,
      planBreakdown: planRows.map((p) => ({ tier: p.tier, count: p.count })),
    },
    recentActivity: recentAudit.map((a) => ({
      action: a.action,
      actorUserId: a.actor_user_id,
      createdAt: a.created_at,
    })),
  };
}

function StatCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-novaArc-elements-background-depth-2 rounded-lg p-4 flex flex-col gap-1">
      <span className="text-novaArc-elements-textSecondary text-sm">{label}</span>
      <span className="text-novaArc-elements-textPrimary text-2xl font-semibold">{value}</span>
    </div>
  );
}

export default function AdminDashboard() {
  const data = useLoaderData<typeof loader>() as LoaderData;
  const { admin, stats, recentActivity } = data;

  const mrrDollars = (stats.mrrCents / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
  });

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      {/* Header */}
      <header className="border-b border-novaArc-elements-borderColor px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="text-lg font-bold">NovaArc Admin</span>
          <span className="bg-purple-500/20 text-purple-400 text-xs px-2 py-0.5 rounded-full">Superadmin</span>
        </div>
        <div className="flex items-center gap-4 text-sm text-novaArc-elements-textSecondary">
          <a href="/" className="hover:text-novaArc-elements-textPrimary transition-colors">← App</a>
          <span>{admin.email}</span>
          <Form method="post" action="/api/auth/logout">
            <button type="submit" className="text-red-400 hover:text-red-300 transition-colors">
              Sign out
            </button>
          </Form>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8 space-y-8">
        {/* Stats grid */}
        <section>
          <h2 className="text-sm font-medium text-novaArc-elements-textSecondary mb-3 uppercase tracking-wider">
            Overview
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <StatCard label="Total Users" value={stats.totalUsers} />
            <StatCard label="Active Users" value={stats.activeUsers} />
            <StatCard label="Demo Accounts" value={stats.demoUsers} />
            <StatCard label="MRR (30d)" value={mrrDollars} />
          </div>
        </section>

        {/* Plan breakdown */}
        <section>
          <h2 className="text-sm font-medium text-novaArc-elements-textSecondary mb-3 uppercase tracking-wider">
            Plans
          </h2>
          <div className="bg-novaArc-elements-background-depth-2 rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-novaArc-elements-borderColor">
                  <th className="text-left px-4 py-2 text-novaArc-elements-textSecondary">Tier</th>
                  <th className="text-right px-4 py-2 text-novaArc-elements-textSecondary">Users</th>
                </tr>
              </thead>
              <tbody>
                {stats.planBreakdown.map((p) => (
                  <tr key={p.tier} className="border-b border-novaArc-elements-borderColor/50">
                    <td className="px-4 py-2 capitalize">{p.tier}</td>
                    <td className="px-4 py-2 text-right">{p.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Quick links */}
        <section>
          <h2 className="text-sm font-medium text-novaArc-elements-textSecondary mb-3 uppercase tracking-wider">
            Management
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            {[
              { label: 'Users', href: '/admin/users' },
              { label: 'Demo Accounts', href: '/admin/demo' },
              { label: 'Payments', href: '/admin/payments' },
              { label: 'Activity Log', href: '/admin/activity' },
              { label: 'Content', href: '/admin/content' },
              { label: 'Marketplace', href: '/admin/marketplace' },
            ].map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="block bg-novaArc-elements-background-depth-2 hover:bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor rounded-lg px-4 py-3 text-sm font-medium transition-colors"
              >
                {link.label}
              </a>
            ))}
          </div>
        </section>

        {/* Recent activity */}
        <section>
          <h2 className="text-sm font-medium text-novaArc-elements-textSecondary mb-3 uppercase tracking-wider">
            Recent Activity
          </h2>
          <div className="bg-novaArc-elements-background-depth-2 rounded-lg divide-y divide-novaArc-elements-borderColor/50">
            {recentActivity.length === 0 && (
              <p className="px-4 py-3 text-novaArc-elements-textSecondary text-sm">No recent activity</p>
            )}
            {recentActivity.map((a, i) => (
              <div key={i} className="flex items-center justify-between px-4 py-3 text-sm">
                <div className="flex flex-col">
                  <span className="font-medium">{a.action}</span>
                  {a.actorUserId && (
                    <span className="text-novaArc-elements-textSecondary text-xs">{a.actorUserId}</span>
                  )}
                </div>
                <span className="text-novaArc-elements-textSecondary text-xs">
                  {new Date(a.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
