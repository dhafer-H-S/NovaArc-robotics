/**
 * /admin/demo — Demo account management
 * Features: create demo accounts, activate/deactivate, view token usage
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useLoaderData, useActionData, useNavigation } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { execute, newId, queryMany, queryOne } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { getClientIp } from '~/lib/middleware/rateLimit';
import { ensurePersonalWorkspace, ensureUserSettings, invalidateUserSessionCache } from '~/lib/services/session';
import { useState } from 'react';

interface DemoRow {
  id: string;
  email: string;
  display_name: string;
  status: string;
  created_at: string;
  token_budget: number | null;
  tokens_used: number;
  expires_at: string | null;
}

interface ActionResult {
  ok: boolean;
  error?: string;
  intent?: string;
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

  const rows = await queryMany<DemoRow>(
    env.DB,
    `SELECT u.id, u.email, u.display_name, u.status, u.created_at,
            s.token_budget, s.tokens_used, s.expires_at
     FROM users u
     LEFT JOIN subscriptions s ON s.user_id = u.id
     WHERE u.account_type = 'demo'
     ORDER BY u.created_at DESC
     LIMIT 200`,
  );

  return { demos: rows, admin: { email: user.email } };
}

// ── Action ────────────────────────────────────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs): Promise<ActionResult | Response> {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  let admin;
  try {
    admin = await requireAuth(request, env, requestId);
    await requireAdmin(admin, env.DB, requestId, ip);
  } catch (r) {
    if (r instanceof Response) return r;
    throw r;
  }

  const formData = await request.formData();
  const intent = String(formData.get('intent') ?? '');

  // ── Activate / Deactivate ─────────────────────────────────────────────────
  if (intent === 'activate' || intent === 'deactivate') {
    const userId = String(formData.get('userId') ?? '');
    if (!userId) return { ok: false, error: 'Missing user ID', intent };
    const newStatus = intent === 'activate' ? 'active' : 'inactive';
    await execute(env.DB, `UPDATE users SET status = ?, updated_at = datetime('now') WHERE id = ?`, newStatus, userId);
    await invalidateUserSessionCache(env.DB, env.SESSIONS, userId);
    return { ok: true, intent };
  }

  // ── Create demo account ───────────────────────────────────────────────────
  if (intent === 'create') {
    const email = String(formData.get('email') ?? '').trim().toLowerCase();
    const displayName = String(formData.get('display_name') ?? '').trim();
    const password = String(formData.get('password') ?? '');
    const tokenBudgetRaw = formData.get('token_budget');
    const tokenBudget = tokenBudgetRaw ? parseInt(String(tokenBudgetRaw), 10) : null;
    const expiresAt = String(formData.get('expires_at') ?? '').trim() || null;

    if (!email || !email.includes('@')) return { ok: false, error: 'Valid email required', intent };
    if (!displayName) return { ok: false, error: 'Display name required', intent };
    if (password && password.length < 8) return { ok: false, error: 'Password must be at least 8 characters', intent };

    const existing = await queryOne<{ id: string }>(env.DB, `SELECT id FROM users WHERE email = ?`, email);
    if (existing) return { ok: false, error: 'Email already registered', intent };

    let passwordHash: string | null = null;
    if (password) {
      try {
        const bcrypt = await import('bcryptjs');
        passwordHash = await bcrypt.hash(password, 10);
      } catch {
        return { ok: false, error: 'Password hashing failed', intent };
      }
    }

    const userId = newId('usr');
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);

    await execute(
      env.DB,
      `INSERT INTO users (id, email, username, display_name, role, status, account_type, password_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'user', 'active', 'demo', ?, ?, ?)`,
      userId, email, email.split('@')[0].slice(0, 30), displayName, passwordHash, now, now,
    );

    await execute(
      env.DB,
      `INSERT INTO subscriptions (user_id, tier, status, monthly_token_quota, tokens_used, token_budget, expires_at, created_at, updated_at)
       VALUES (?, 'demo', 'active', 0, 0, ?, ?, datetime('now'), datetime('now'))`,
      userId, tokenBudget ?? null, expiresAt ?? null,
    );

    await ensurePersonalWorkspace(env.DB, userId, displayName || email);
    await ensureUserSettings(env.DB, userId);

    return { ok: true, intent };
  }

  return { ok: false, error: 'Unknown intent', intent };
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function AdminDemoPage() {
  const { demos, admin } = useLoaderData<typeof loader>();
  const actionData = useActionData<ActionResult>();
  const navigation = useNavigation();
  const [showCreate, setShowCreate] = useState(false);
  const isSubmitting = navigation.state === 'submitting';

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary">
      <header className="border-b border-novaArc-elements-borderColor px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <a href="/admin" className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary text-sm">← Admin</a>
          <span className="text-lg font-bold">Demo Accounts</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-novaArc-elements-textSecondary">{admin.email}</span>
          <button
            onClick={() => setShowCreate((v) => !v)}
            className="bg-accent text-white text-sm px-3 py-1.5 rounded-lg hover:bg-accent/90 transition-colors"
          >
            + Create demo account
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8">

        {/* Action feedback */}
        {actionData && !actionData.ok && (
          <div className="mb-4 bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-lg px-4 py-3">
            {actionData.error}
          </div>
        )}
        {actionData?.ok && actionData.intent === 'create' && (
          <div className="mb-4 bg-green-500/10 border border-green-500/30 text-green-400 text-sm rounded-lg px-4 py-3">
            Demo account created successfully.
          </div>
        )}

        {/* Create form */}
        {showCreate && (
          <div className="mb-6 bg-novaArc-elements-background-depth-2 border border-novaArc-elements-borderColor rounded-lg p-5">
            <h2 className="font-semibold text-sm mb-4">Create demo account</h2>
            <Form method="post" className="grid grid-cols-2 gap-4">
              <input type="hidden" name="intent" value="create" />
              <div>
                <label className="block text-xs text-novaArc-elements-textSecondary mb-1">Email *</label>
                <input name="email" type="email" required placeholder="demo@example.com"
                  className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-accent" />
              </div>
              <div>
                <label className="block text-xs text-novaArc-elements-textSecondary mb-1">Display name *</label>
                <input name="display_name" type="text" required placeholder="Demo User"
                  className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-accent" />
              </div>
              <div>
                <label className="block text-xs text-novaArc-elements-textSecondary mb-1">Password (optional)</label>
                <input name="password" type="password" placeholder="Min. 8 chars"
                  className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-accent" />
              </div>
              <div>
                <label className="block text-xs text-novaArc-elements-textSecondary mb-1">Token budget (blank = unlimited)</label>
                <input name="token_budget" type="number" min="0" placeholder="e.g. 500000"
                  className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-accent" />
              </div>
              <div>
                <label className="block text-xs text-novaArc-elements-textSecondary mb-1">Expires at (blank = never)</label>
                <input name="expires_at" type="date"
                  className="w-full bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-accent" />
              </div>
              <div className="flex items-end gap-3">
                <button type="button" onClick={() => setShowCreate(false)}
                  className="text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary">
                  Cancel
                </button>
                <button type="submit" disabled={isSubmitting}
                  className="bg-accent text-white text-sm px-4 py-2 rounded-lg hover:bg-accent/90 transition-colors disabled:opacity-50">
                  {isSubmitting ? 'Creating…' : 'Create account'}
                </button>
              </div>
            </Form>
          </div>
        )}

        {/* Table */}
        <div className="bg-novaArc-elements-background-depth-2 rounded-lg overflow-hidden border border-novaArc-elements-borderColor">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-novaArc-elements-borderColor text-novaArc-elements-textSecondary">
                <th className="px-4 py-3 text-left font-medium">Email</th>
                <th className="px-4 py-3 text-left font-medium">Name</th>
                <th className="px-4 py-3 text-left font-medium">Status</th>
                <th className="px-4 py-3 text-right font-medium">Tokens used</th>
                <th className="px-4 py-3 text-right font-medium">Budget</th>
                <th className="px-4 py-3 text-left font-medium">Expires</th>
                <th className="px-4 py-3 text-left font-medium">Created</th>
                <th className="px-4 py-3 text-left font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-novaArc-elements-borderColor/50">
              {demos.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-novaArc-elements-textSecondary">
                    No demo accounts yet.
                  </td>
                </tr>
              )}
              {demos.map((d: DemoRow) => (
                <tr key={d.id} className="hover:bg-novaArc-elements-background-depth-3 transition-colors">
                  <td className="px-4 py-3 font-mono text-xs">{d.email}</td>
                  <td className="px-4 py-3">{d.display_name}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs ${d.status === 'active' ? 'bg-green-500/20 text-green-400' : 'bg-red-500/20 text-red-400'}`}>
                      {d.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{(d.tokens_used ?? 0).toLocaleString()}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-novaArc-elements-textSecondary">
                    {d.token_budget != null ? d.token_budget.toLocaleString() : '∞'}
                  </td>
                  <td className="px-4 py-3 text-xs text-novaArc-elements-textSecondary">
                    {d.expires_at ? new Date(d.expires_at).toLocaleDateString() : '—'}
                  </td>
                  <td className="px-4 py-3 text-xs text-novaArc-elements-textSecondary">
                    {new Date(d.created_at).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3">
                    {d.status !== 'active' ? (
                      <Form method="post">
                        <input type="hidden" name="intent" value="activate" />
                        <input type="hidden" name="userId" value={d.id} />
                        <button type="submit" disabled={isSubmitting}
                          className="text-xs px-2 py-1 rounded bg-green-500/20 text-green-400 hover:bg-green-500/30 transition-colors disabled:opacity-50">
                          Activate
                        </button>
                      </Form>
                    ) : (
                      <Form method="post">
                        <input type="hidden" name="intent" value="deactivate" />
                        <input type="hidden" name="userId" value={d.id} />
                        <button type="submit" disabled={isSubmitting}
                          className="text-xs px-2 py-1 rounded bg-red-500/20 text-red-400 hover:bg-red-500/30 transition-colors disabled:opacity-50">
                          Deactivate
                        </button>
                      </Form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-novaArc-elements-textSecondary">{demos.length} demo account{demos.length !== 1 ? 's' : ''}</p>
      </main>
    </div>
  );
}
