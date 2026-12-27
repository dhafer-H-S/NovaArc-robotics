/**
 * /admin/activity — Audit log viewer
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { queryMany } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';

interface AuditRow {
  id: string;
  actor_user_id: string | null;
  actor_email: string | null;
  entity_type: string;
  entity_id: string | null;
  action: string;
  ip: string | null;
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

  const url = new URL(request.url);
  const filterAction = url.searchParams.get('action') ?? '';
  const query = url.searchParams.get('q') ?? '';

  const searchText = query.trim() || filterAction.trim();

  const rows = await queryMany<AuditRow>(
    env.DB,
    `SELECT ae.id, ae.actor_user_id, u.email as actor_email,
            ae.entity_type, ae.entity_id, ae.action, ae.ip, ae.created_at
     FROM audit_events ae
     LEFT JOIN users u ON u.id = ae.actor_user_id
     WHERE ? = '' OR (
       ae.action LIKE '%' || ? || '%'
       OR ae.entity_type LIKE '%' || ? || '%'
       OR COALESCE(ae.entity_id, '') LIKE '%' || ? || '%'
       OR COALESCE(u.email, '') LIKE '%' || ? || '%'
       OR COALESCE(ae.ip, '') LIKE '%' || ? || '%'
     )
     ORDER BY ae.created_at DESC
     LIMIT 200`,
    searchText, searchText, searchText, searchText, searchText, searchText,
  );

  return { events: rows, filterAction: searchText, admin: { email: user.email } };
}

export default function AdminActivityPage() {
  const { events, filterAction, admin } = useLoaderData<typeof loader>();

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <header className="border-b border-novaArc-elements-borderColor px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <a href="/admin" className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary text-sm">← Admin</a>
          <span className="text-lg font-bold">Activity Log</span>
        </div>
        <span className="text-sm text-novaArc-elements-textSecondary">{admin.email}</span>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8">
        <form method="get" className="mb-6">
          <input
            type="search"
            name="q"
            defaultValue={filterAction}
            placeholder="Search actions, entity types, IDs, emails, or IPs…"
            className="w-full max-w-sm bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-lg px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
          />
        </form>

        <div className="bg-novaArc-elements-background-depth-2 rounded-lg overflow-hidden border border-novaArc-elements-borderColor">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-novaArc-elements-borderColor text-novaArc-elements-textSecondary">
                <th className="px-4 py-3 text-left font-medium">Action</th>
                <th className="px-4 py-3 text-left font-medium">Actor</th>
                <th className="px-4 py-3 text-left font-medium">Entity</th>
                <th className="px-4 py-3 text-left font-medium">IP</th>
                <th className="px-4 py-3 text-left font-medium">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-novaArc-elements-borderColor/50">
              {events.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-novaArc-elements-textSecondary">
                    No events found.
                  </td>
                </tr>
              )}
              {events.map((e: AuditRow) => (
                <tr key={e.id} className="hover:bg-novaArc-elements-background-depth-3 transition-colors">
                  <td className="px-4 py-3 font-mono text-xs">{e.action}</td>
                  <td className="px-4 py-3 text-xs text-novaArc-elements-textSecondary">{e.actor_email ?? e.actor_user_id ?? '—'}</td>
                  <td className="px-4 py-3 text-xs text-novaArc-elements-textSecondary">
                    {e.entity_type}{e.entity_id ? ` / ${e.entity_id.slice(0, 8)}…` : ''}
                  </td>
                  <td className="px-4 py-3 text-xs font-mono text-novaArc-elements-textSecondary">{e.ip ?? '—'}</td>
                  <td className="px-4 py-3 text-xs text-novaArc-elements-textSecondary">
                    {new Date(e.created_at).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-novaArc-elements-textSecondary">{events.length} event{events.length !== 1 ? 's' : ''} shown (max 200)</p>
      </main>
    </div>
  );
}
