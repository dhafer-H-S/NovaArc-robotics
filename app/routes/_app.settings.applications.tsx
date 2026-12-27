/**
 * _app.settings.applications.tsx — External app integrations (route: /settings/applications)
 *
 * Spec: 10-settings-applications.md
 * Shows: GitHub, Supabase, Netlify, Figma integration cards.
 * Connect: redirects to OAuth endpoint. Disconnect: POST to API.
 * Status from: URL search params after OAuth callback (?provider=github&status=connected)
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useLoaderData, useSearchParams } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { getUserDbPreference, setUserDefaultDbPreference, type DbProvider } from '~/lib/db-provider';
import { classNames } from '~/utils/classNames';

// ── Types ─────────────────────────────────────────────────────────────────────

type IntegrationStatus = 'connected' | 'disconnected' | 'error' | 'pending';

interface Integration {
  provider: string;
  label: string;
  description: string;
  icon: string;
  iconColor: string;
  status: IntegrationStatus;
  accountLabel: string | null;
  connectedAt: string | null;
  scopes: string[];
  helpUrl: string;
  managementUrl: string | null;
  revokeUrl: string | null;
  comingSoon?: boolean;
}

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

  // Fetch integration statuses from API
  let apiItems: Record<string, { status: IntegrationStatus; connectedAt: string | null; accountLabel: string | null; scopes: string[] }> = {};

  try {
    const cookieHeader = request.headers.get('Cookie') ?? '';
    const url = new URL(request.url);
    const base = `${url.protocol}//${url.host}`;
    const res = await fetch(`${base}/api/me/app-integrations`, {
      headers: { Cookie: cookieHeader },
    });
    if (res.ok) {
      const data = (await res.json()) as { items: Array<{ provider: string; status: IntegrationStatus; connectedAt: string | null; accountLabel: string | null; scopes: string[] }> };
      for (const item of data.items) {
        apiItems[item.provider] = {
          status: item.status,
          connectedAt: item.connectedAt,
          accountLabel: item.accountLabel,
          scopes: item.scopes,
        };
      }
    }
  } catch {
    // Fall through to disconnected defaults
  }

  function getStatus(provider: string): IntegrationStatus {
    return apiItems[provider]?.status ?? 'disconnected';
  }

  const integrations: Integration[] = [
    {
      provider: 'github',
      label: 'GitHub',
      description: 'Connect GitHub to import repos, push code, and create PRs from your projects.',
      icon: 'i-ph:github-logo-bold',
      iconColor: 'text-novaArc-elements-textPrimary',
      status: getStatus('github'),
      accountLabel: apiItems['github']?.accountLabel ?? null,
      connectedAt: apiItems['github']?.connectedAt ?? null,
      scopes: apiItems['github']?.scopes ?? ['repo', 'read:org'],
      helpUrl: '/help/connectors',
      managementUrl: 'https://github.com/settings/apps/authorizations',
      revokeUrl: 'https://github.com/settings/apps/authorizations',
    },
    {
      provider: 'supabase',
      label: 'Supabase',
      description: 'Link your Supabase project for database access, auth, and storage.',
      icon: 'i-ph:database-bold',
      iconColor: 'text-green-400',
      status: getStatus('supabase'),
      accountLabel: apiItems['supabase']?.accountLabel ?? null,
      connectedAt: apiItems['supabase']?.connectedAt ?? null,
      scopes: apiItems['supabase']?.scopes ?? [],
      helpUrl: '/help#supabase-connector',
      managementUrl: null,
      revokeUrl: null,
    },
    {
      provider: 'netlify',
      label: 'Netlify',
      description: 'Deploy and manage your sites via Netlify directly from NovaArc.',
      icon: 'i-ph:globe-bold',
      iconColor: 'text-teal-400',
      status: getStatus('netlify'),
      accountLabel: apiItems['netlify']?.accountLabel ?? null,
      connectedAt: apiItems['netlify']?.connectedAt ?? null,
      scopes: apiItems['netlify']?.scopes ?? [],
      helpUrl: '/help#netlify-connector',
      managementUrl: null,
      revokeUrl: null,
      comingSoon: true,
    },
    {
      provider: 'figma',
      label: 'Figma',
      description: 'Import Figma designs and generate code from components.',
      icon: 'i-ph:figma-logo-bold',
      iconColor: 'text-purple-400',
      status: getStatus('figma'),
      accountLabel: apiItems['figma']?.accountLabel ?? null,
      connectedAt: apiItems['figma']?.connectedAt ?? null,
      scopes: apiItems['figma']?.scopes ?? [],
      helpUrl: '/help#figma-connector',
      managementUrl: null,
      revokeUrl: null,
      comingSoon: true,
    },
  ];

  const dbPref = await getUserDbPreference(env, user.id).catch(() => null);
  const defaultDb: 'novarc' | 'supabase' | null = dbPref?.defaultDbProvider ?? null;

  return json({ integrations, defaultDb });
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
  const provider = fd.get('provider') as string;

  const cookieHeader = request.headers.get('Cookie') ?? '';
  const url = new URL(request.url);
  const base = `${url.protocol}//${url.host}`;

  if (intent === 'disconnect') {
    await fetch(`${base}/api/me/app-integrations/${provider}`, {
      method: 'DELETE',
      headers: { Cookie: cookieHeader },
    });
    throw redirect(`/settings/applications?provider=${provider}&status=disconnected`);
  }

  if (intent === 'setDefaultDb') {
    const value = fd.get('value') as string;
    const dbValue: DbProvider | null =
      value === 'novarc' || value === 'supabase' ? value : null;
    await setUserDefaultDbPreference({ env, userId: user.id, provider: dbValue, confirmed: true }).catch(() => undefined);
    throw redirect('/settings/applications?updated=defaultDb');
  }

  return json({ ok: false, error: 'Unknown intent' }, { status: 400 });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

const STATUS_CHIP: Record<IntegrationStatus, { label: string; cls: string }> = {
  connected:    { label: 'Connected',    cls: 'bg-green-500/10 text-green-400 border-green-500/20' },
  disconnected: { label: 'Not connected', cls: 'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary border-novaArc-elements-borderColor' },
  error:        { label: 'Error',        cls: 'bg-red-500/10 text-red-400 border-red-500/20' },
  pending:      { label: 'Connecting…',  cls: 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20' },
};

// ── Page ──────────────────────────────────────────────────────────────────────

export default function ApplicationsPage() {
  const { integrations, defaultDb } = useLoaderData<typeof loader>();
  const [searchParams] = useSearchParams();

  const notifyProvider = searchParams.get('provider');
  const notifyStatus = searchParams.get('status');

  return (
    <div className="max-w-2xl mx-auto px-6 py-8">
      <div className="mb-6">
        <h1 className="text-xl font-bold text-novaArc-elements-textPrimary">Applications</h1>
        <p className="text-sm text-novaArc-elements-textSecondary mt-1">
          Manage external app integrations.
        </p>
      </div>

      {/* OAuth callback notification */}
      {(notifyProvider && notifyStatus || searchParams.get('updated') === 'defaultDb') && (
        <div className={classNames(
          'mb-5 px-4 py-3 rounded-lg border text-sm',
          notifyStatus === 'connected' || searchParams.get('updated') === 'defaultDb'
            ? 'bg-green-500/10 border-green-500/30 text-green-400'
            : notifyStatus === 'not_configured'
            ? 'bg-yellow-500/10 border-yellow-500/30 text-yellow-400'
            : 'bg-red-500/10 border-red-500/30 text-red-400',
        )}>
          {searchParams.get('updated') === 'defaultDb'
            ? 'Default database preference saved.'
            : notifyStatus === 'connected'
            ? `${notifyProvider} connected successfully.`
            : notifyStatus === 'not_configured'
            ? `${notifyProvider} OAuth is not yet configured. Contact your administrator to set up the ${notifyProvider} OAuth app credentials.`
            : `Failed to connect ${notifyProvider}. Please try again.`}
        </div>
      )}

      <div className="flex flex-col gap-4">
        {/* ── NovaArc Database — built-in, no OAuth needed ── */}
        <div className="rounded-xl border border-violet-500/30 bg-novaArc-elements-background-depth-2 p-5">
          <div className="flex items-start gap-4">
            {/* Icon */}
            <div
              className="w-9 h-9 flex items-center justify-center flex-shrink-0 rounded-lg"
              style={{ background: 'linear-gradient(135deg,#7c3aed,#4f46e5)' }}
            >
              <div className="i-ph:database-duotone text-white" style={{ width: 18, height: 18 }} />
            </div>

            {/* Body */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center flex-wrap gap-2 mb-1">
                <p className="text-sm font-semibold text-novaArc-elements-textPrimary">NovaArc Database</p>
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full border border-violet-500/40 text-violet-400 bg-violet-500/10">
                  Built-in
                </span>
                {defaultDb === 'novarc' && (
                  <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full border bg-green-500/10 text-green-400 border-green-500/20">
                    Default
                  </span>
                )}
              </div>
              <p className="text-xs text-novaArc-elements-textSecondary">
                NovaArc&apos;s built-in database — instant setup, no configuration needed. Nova connects it automatically when your project needs persistent storage, auth, or backend features.
              </p>

              <div className="mt-3 flex flex-wrap gap-2 items-center">
                <p className="text-xs text-novaArc-elements-textTertiary">Default for new projects:</p>
                <Form method="post" className="flex gap-2">
                  <input type="hidden" name="intent" value="setDefaultDb" />
                  {defaultDb !== 'novarc' ? (
                    <button
                      type="submit"
                      name="value"
                      value="novarc"
                      className="text-xs px-3 py-1.5 rounded-lg border border-violet-500/50 text-violet-300 bg-violet-500/10 hover:bg-violet-500/20 transition-colors font-medium"
                    >
                      Set as default
                    </button>
                  ) : (
                    <button
                      type="submit"
                      name="value"
                      value=""
                      className="text-xs px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-red-400 hover:border-red-500/30 transition-colors"
                    >
                      Remove default
                    </button>
                  )}
                </Form>
              </div>
            </div>
          </div>
        </div>

        {integrations.map((intg) => {
          const chip = STATUS_CHIP[intg.status];
          return (
            <div
              key={intg.provider}
              className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5"
            >
              <div className="flex items-start gap-4">
                {/* Icon */}
                <div className={classNames('w-9 h-9 flex items-center justify-center flex-shrink-0', intg.iconColor)}>
                  <div className={classNames(intg.icon, 'w-7 h-7')} />
                </div>

                {/* Body */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <p className="text-sm font-semibold text-novaArc-elements-textPrimary">{intg.label}</p>
                    {intg.comingSoon ? (
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full border border-accent/40 text-accent bg-accent/10">
                        Coming soon
                      </span>
                    ) : (
                      <span className={classNames('text-[10px] font-medium px-1.5 py-0.5 rounded-full border', chip.cls)}>
                        {chip.label}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-novaArc-elements-textSecondary">{intg.description}</p>

                  {intg.status === 'connected' && intg.accountLabel && (
                    <p className="text-xs text-novaArc-elements-textSecondary mt-1">
                      Logged in as <span className="font-medium text-novaArc-elements-textPrimary">@{intg.accountLabel}</span>
                      {intg.connectedAt && ` · since ${formatDate(intg.connectedAt)}`}
                    </p>
                  )}

                  {/* GitHub specific: show revoke instructions */}
                  {intg.provider === 'github' && intg.status === 'connected' && intg.revokeUrl && (
                    <p className="text-xs text-novaArc-elements-textSecondary mt-2">
                      To revoke GitHub access,{' '}
                      <a href={intg.revokeUrl} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                        manage authorizations on GitHub ↗
                      </a>
                    </p>
                  )}
                </div>

                {/* Action */}
                <div className="flex-shrink-0">
                  {intg.comingSoon ? (
                    <span className="text-xs px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary opacity-50 cursor-not-allowed">
                      Coming soon
                    </span>
                  ) : intg.status === 'connected' && intg.provider !== 'github' ? (
                    <Form method="post">
                      <input type="hidden" name="intent" value="disconnect" />
                      <input type="hidden" name="provider" value={intg.provider} />
                      <button
                        type="submit"
                        className="text-xs px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-red-400 hover:border-red-500/30 transition-colors"
                      >
                        Disconnect
                      </button>
                    </Form>
                  ) : intg.status !== 'connected' ? (
                    <Form method="post" action={`/api/me/app-integrations/${intg.provider}/connect`}>
                      <button
                        type="submit"
                        className="text-xs px-3 py-1.5 rounded-lg bg-accent text-white font-medium hover:bg-accent/90 transition-colors"
                      >
                        Connect
                      </button>
                    </Form>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer */}
      <p className="mt-6 text-xs text-novaArc-elements-textSecondary text-center">
        Connected apps can be reviewed and revoked in each service&apos;s settings.
        Contact <a href="mailto:support@novaarc.app" className="hover:text-novaArc-elements-textPrimary underline underline-offset-2">support@novaarc.app</a> if you have any issues.
      </p>
    </div>
  );
}
