/**
 * _app.settings.cloud.tsx — Cloud features and domains (route: /settings/cloud)
 *
 * Spec: 11-settings-cloud.md
 * Tabs: Overview (cloud capabilities + usage) | Your domains (list + add/remove).
 * Plan-gates: cloud features require pro+ tier.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useLoaderData, useSearchParams } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const sub = await queryOne<{ tier: string }>(
    env.DB,
    `SELECT tier FROM subscriptions WHERE user_id = ?`,
    user.id,
  );

  const tier = sub?.tier ?? 'free';
  const cloudEnabled = ['pro', 'teams', 'enterprise'].includes(tier);

  // Fetch cloud overview and domains if enabled
  let overview = {
    hostingRequestsThisMonth: 0,
    bandwidthGbThisMonth: 0,
    publishedSites: 0,
  };

  let domains: Array<{
    domainId: string;
    hostname: string;
    status: string;
    sslStatus: string;
    lastCheckedAt: string;
  }> = [];

  if (cloudEnabled) {
    try {
      const cookieHeader = request.headers.get('Cookie') ?? '';
      const url = new URL(request.url);
      const base = `${url.protocol}//${url.host}`;

      const [ovRes, domRes] = await Promise.all([
        fetch(`${base}/api/me/cloud/overview`, { headers: { Cookie: cookieHeader } }),
        fetch(`${base}/api/me/cloud/domains?limit=20`, { headers: { Cookie: cookieHeader } }),
      ]);

      if (ovRes.ok) {
        const d = (await ovRes.json()) as { usage?: typeof overview };
        overview = d.usage ?? overview;
      }

      if (domRes.ok) {
        const d = (await domRes.json()) as { items?: typeof domains };
        domains = d.items ?? [];
      }
    } catch {
      // Use defaults
    }
  }

  return json({ tier, cloudEnabled, overview, domains });
}

// ── Action ────────────────────────────────────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const fd = await request.formData();
  const intent = fd.get('intent') as string;
  const cookieHeader = request.headers.get('Cookie') ?? '';
  const url = new URL(request.url);
  const base = `${url.protocol}//${url.host}`;

  if (intent === 'add-domain') {
    const hostname = (fd.get('hostname') as string | null)?.trim();
    if (!hostname) return json({ ok: false, error: 'Hostname is required' }, { status: 400 });

    const res = await fetch(`${base}/api/me/cloud/domains`, {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: hostname }),
    });

    if (!res.ok) return json({ ok: false, error: 'Failed to add domain' }, { status: 400 });
    throw redirect('/settings/cloud?tab=domains');
  }

  if (intent === 'remove-domain') {
    const domainId = fd.get('domainId') as string;
    await fetch(`${base}/api/me/cloud/domains/${domainId}`, {
      method: 'DELETE',
      headers: { Cookie: cookieHeader },
    });
    throw redirect('/settings/cloud?tab=domains');
  }

  return json({ ok: false, error: 'Unknown intent' }, { status: 400 });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const SSL_CHIP: Record<string, string> = {
  issued:  'text-green-400',
  pending: 'text-yellow-400',
  failed:  'text-red-400',
};

const DOMAIN_STATUS_CHIP: Record<string, string> = {
  active:               'bg-green-500/10 text-green-400',
  verification_required:'bg-yellow-500/10 text-yellow-400',
  inactive:             'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary',
};

// ── Page ──────────────────────────────────────────────────────────────────────

export default function CloudPage() {
  return (
    <div className="max-w-3xl mx-auto px-6 py-8">
      <div className="mb-6">
        <h1 className="text-xl font-bold text-novaArc-elements-textPrimary">Cloud</h1>
        <p className="text-sm text-novaArc-elements-textSecondary mt-1">
          Hosting, analytics, and custom domain management.
        </p>
      </div>

      <div className="flex flex-col items-center justify-center py-24 text-center">
        <div className="w-16 h-16 rounded-2xl bg-accent/10 flex items-center justify-center mb-5">
          <div className="i-ph:cloud-bold w-8 h-8 text-accent" />
        </div>
        <h2 className="text-lg font-semibold text-novaArc-elements-textPrimary mb-2">Coming soon</h2>
        <p className="text-sm text-novaArc-elements-textSecondary max-w-sm">
          Cloud hosting, custom domains, and analytics are on the way.
          Stay tuned for updates.
        </p>
      </div>
    </div>
  );
}
