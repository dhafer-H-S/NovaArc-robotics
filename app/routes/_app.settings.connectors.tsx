/**
 * _app.settings.connectors.tsx — MCP connector management (route: /settings/connectors)
 *
 * Spec: 13-settings-connectors-mcp.md
 * Built-in catalog: Notion, Linear, GitHub, Context7, Miro, Sentry, Granola, Shaders, Jira
 * Custom connectors: name + URL + transport + auth type
 * Actions: add built-in, add custom, disconnect, refresh, enable/disable tools
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { useState } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { classNames } from '~/utils/classNames';

// ── Types ─────────────────────────────────────────────────────────────────────

type ConnectorStatus = 'connected' | 'offline' | 'error' | 'pending';
type TransportType = 'http' | 'sse';
type AuthType = 'api_key' | 'mcp_oauth' | 'none';

interface ConnectorTool {
  name: string;
  enabled: boolean;
}

interface Connector {
  connectorId: string;
  name: string;
  provider: string;
  isBuiltIn: boolean;
  catalogKey: string | null;
  transport: TransportType;
  authType: AuthType;
  status: ConnectorStatus;
  autoEnableForNewProjects: boolean;
  tools: ConnectorTool[];
  updatedAt: string;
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

  const cookieHeader = request.headers.get('Cookie') ?? '';
  const url = new URL(request.url);
  const base = `${url.protocol}//${url.host}`;

  let connectors: Connector[] = [];

  try {
    const res = await fetch(`${base}/api/me/connectors`, { headers: { Cookie: cookieHeader } });
    if (res.ok) {
      const data = (await res.json()) as { items?: Connector[] };
      connectors = data.items ?? [];
    }
  } catch {
    // Use empty defaults
  }

  return json({ connectors });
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

  if (intent === 'add-builtin') {
    const catalogKey = fd.get('catalogKey') as string;
    const res = await fetch(`${base}/api/me/connectors`, {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ catalogKey, isBuiltIn: true }),
    });
    if (!res.ok) return json({ ok: false, error: 'Failed to add connector.' }, { status: 400 });
    return json({ ok: true });
  }

  if (intent === 'add-custom') {
    const name = fd.get('name') as string;
    const connectorUrl = fd.get('url') as string;
    const transport = fd.get('transport') as TransportType;
    const authType = fd.get('authType') as AuthType;

    if (!name || !connectorUrl) return json({ ok: false, error: 'Name and URL are required.' }, { status: 400 });

    const res = await fetch(`${base}/api/me/connectors`, {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, provider: 'custom', url: connectorUrl, transport, authType, isBuiltIn: false, autoEnableForNewProjects: false }),
    });
    if (!res.ok) return json({ ok: false, error: 'Failed to add custom connector.' }, { status: 400 });
    return json({ ok: true });
  }

  if (intent === 'disconnect') {
    const connectorId = fd.get('connectorId') as string;
    await fetch(`${base}/api/me/connectors/${connectorId}`, {
      method: 'DELETE',
      headers: { Cookie: cookieHeader },
    });
    return json({ ok: true });
  }

  if (intent === 'refresh') {
    const connectorId = fd.get('connectorId') as string;
    await fetch(`${base}/api/me/connectors/${connectorId}/refresh`, {
      method: 'POST',
      headers: { Cookie: cookieHeader },
    });
    return json({ ok: true });
  }

  return json({ ok: false, error: 'Unknown intent' }, { status: 400 });
}

// ── Static catalog ────────────────────────────────────────────────────────────

const BUILTIN_CATALOG = [
  { key: 'notion',   label: 'Notion',   icon: 'i-ph:note-pencil-bold',  auth: 'mcp_oauth' as AuthType },
  { key: 'linear',   label: 'Linear',   icon: 'i-ph:kanban-bold',       auth: 'mcp_oauth' as AuthType },
  { key: 'github',   label: 'GitHub',   icon: 'i-ph:github-logo-bold',  auth: 'mcp_oauth' as AuthType },
  { key: 'context7', label: 'Context7', icon: 'i-ph:book-open-bold',    auth: 'api_key' as AuthType },
  { key: 'miro',     label: 'Miro',     icon: 'i-ph:chalkboard-bold',   auth: 'mcp_oauth' as AuthType },
  { key: 'sentry',   label: 'Sentry',   icon: 'i-ph:bug-bold',          auth: 'api_key' as AuthType },
  { key: 'granola',  label: 'Granola',  icon: 'i-ph:microphone-bold',   auth: 'mcp_oauth' as AuthType },
  { key: 'shaders',  label: 'Shaders',  icon: 'i-ph:magic-wand-bold',   auth: 'none' as AuthType },
  { key: 'jira',     label: 'Jira',     icon: 'i-ph:ticket-bold',       auth: 'mcp_oauth' as AuthType },
];

const STATUS_CHIP: Record<ConnectorStatus, { label: string; cls: string }> = {
  connected: { label: 'Connected',  cls: 'bg-green-500/10 text-green-400 border-green-500/20' },
  offline:   { label: 'Offline',    cls: 'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary border-novaArc-elements-borderColor' },
  error:     { label: 'Error',      cls: 'bg-red-500/10 text-red-400 border-red-500/20' },
  pending:   { label: 'Connecting', cls: 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20' },
};

// ── Page ──────────────────────────────────────────────────────────────────────

export default function ConnectorsPage() {
  const { connectors } = useLoaderData<typeof loader>();
  const actionData = useActionData<{ ok: boolean; error?: string }>();
  const navigation = useNavigation();
  const isSaving = navigation.state === 'submitting';

  const [showCustomForm, setShowCustomForm] = useState(false);
  const [expandedConnector, setExpandedConnector] = useState<string | null>(null);

  const connectedKeys = new Set(connectors.filter((c) => c.catalogKey).map((c) => c.catalogKey!));

  return (
    <div className="max-w-3xl mx-auto px-6 py-8">
      <div className="mb-6">
        <h1 className="text-xl font-bold text-novaArc-elements-textPrimary">Connectors (MCP)</h1>
        <p className="text-sm text-novaArc-elements-textSecondary mt-1">
          Connect external tools and services via Model Context Protocol.
        </p>
      </div>

      {actionData?.ok === false && actionData.error && (
        <div className="mb-4 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
          {actionData.error}
        </div>
      )}

      {/* ── Built-in catalog ──────────────────────────────────── */}
      <h2 className="text-xs font-semibold uppercase tracking-wider text-novaArc-elements-textSecondary mb-3">Built-in</h2>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-6">
        {BUILTIN_CATALOG.map((item) => {
          const isConnected = connectedKeys.has(item.key);
          return (
            <div
              key={item.key}
              className={classNames(
                'rounded-xl border p-3 flex flex-col gap-2 transition-colors',
                isConnected
                  ? 'border-accent/30 bg-accent/5'
                  : 'border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2',
              )}
            >
              <div className="flex items-center gap-2">
                <div className={classNames(item.icon, 'w-5 h-5 text-novaArc-elements-textSecondary')} />
                <p className="text-sm font-medium text-novaArc-elements-textPrimary">{item.label}</p>
              </div>
              <p className="text-[10px] text-novaArc-elements-textSecondary uppercase tracking-wide">{item.auth.replace('_', ' ')}</p>
              {isConnected ? (
                <span className="text-[10px] font-medium text-green-400">Connected</span>
              ) : (
                <Form method="post" className="mt-auto">
                  <input type="hidden" name="intent" value="add-builtin" />
                  <input type="hidden" name="catalogKey" value={item.key} />
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="w-full text-xs font-medium px-2 py-1 rounded-lg border border-novaArc-elements-borderColor text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors disabled:opacity-50"
                  >
                    Connect
                  </button>
                </Form>
              )}
            </div>
          );
        })}

        {/* Add custom */}
        <button
          type="button"
          onClick={() => setShowCustomForm(true)}
          className="rounded-xl border border-dashed border-novaArc-elements-borderColor p-3 flex flex-col items-center justify-center gap-2 hover:border-accent/40 hover:bg-accent/5 transition-colors"
        >
          <div className="i-ph:plus-circle-bold w-5 h-5 text-novaArc-elements-textSecondary" />
          <p className="text-xs text-novaArc-elements-textSecondary">Add custom</p>
        </button>
      </div>

      {/* ── Custom connector form ──────────────────────────────── */}
      {showCustomForm && (
        <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5 mb-6">
          <h3 className="text-sm font-semibold text-novaArc-elements-textPrimary mb-4">Add custom connector</h3>
          <Form method="post" className="flex flex-col gap-3" onSubmit={() => setShowCustomForm(false)}>
            <input type="hidden" name="intent" value="add-custom" />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-novaArc-elements-textSecondary mb-1 block">Name</label>
                <input name="name" type="text" required placeholder="My MCP Server"
                  className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 transition-colors" />
              </div>
              <div>
                <label className="text-xs text-novaArc-elements-textSecondary mb-1 block">URL</label>
                <input name="url" type="url" required placeholder="https://your-server.com/mcp"
                  className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-sm text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 transition-colors" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-novaArc-elements-textSecondary mb-1 block">Transport</label>
                <select name="transport" defaultValue="http"
                  className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-sm text-novaArc-elements-textPrimary focus:outline-none">
                  <option value="http">HTTP</option>
                  <option value="sse">SSE</option>
                </select>
              </div>
              <div>
                <label className="text-xs text-novaArc-elements-textSecondary mb-1 block">Auth</label>
                <select name="authType" defaultValue="none"
                  className="w-full px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-sm text-novaArc-elements-textPrimary focus:outline-none">
                  <option value="none">None</option>
                  <option value="api_key">API key</option>
                  <option value="mcp_oauth">MCP OAuth</option>
                </select>
              </div>
            </div>
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setShowCustomForm(false)}
                className="px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-xs text-novaArc-elements-textSecondary hover:bg-novaArc-elements-item-backgroundActive transition-colors">
                Cancel
              </button>
              <button type="submit" disabled={isSaving}
                className="px-3 py-1.5 rounded-lg bg-accent text-white text-xs font-medium disabled:opacity-50 hover:bg-accent/90 transition-colors">
                Add connector
              </button>
            </div>
          </Form>
        </div>
      )}

      {/* ── Connected connectors list ─────────────────────────── */}
      {connectors.length > 0 && (
        <>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-novaArc-elements-textSecondary mb-3">Connected</h2>
          <div className="flex flex-col gap-2">
            {connectors.map((c) => {
              const chip = STATUS_CHIP[c.status];
              const isExpanded = expandedConnector === c.connectorId;
              return (
                <div key={c.connectorId} className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-hidden">
                  <div
                    className="flex items-center gap-3 px-4 py-3 cursor-pointer hover:bg-novaArc-elements-item-backgroundActive transition-colors"
                    onClick={() => setExpandedConnector(isExpanded ? null : c.connectorId)}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium text-novaArc-elements-textPrimary">{c.name}</p>
                        <span className={classNames('text-[10px] font-medium px-1.5 py-0.5 rounded-full border', chip.cls)}>
                          {chip.label}
                        </span>
                        {!c.isBuiltIn && (
                          <span className="text-[10px] text-novaArc-elements-textSecondary">Custom</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Form method="post" onClick={(e) => e.stopPropagation()}>
                        <input type="hidden" name="intent" value="refresh" />
                        <input type="hidden" name="connectorId" value={c.connectorId} />
                        <button type="submit" aria-label="Refresh"
                          className="w-7 h-7 flex items-center justify-center rounded text-novaArc-elements-textSecondary hover:bg-novaArc-elements-item-backgroundActive transition-colors">
                          <div className="i-ph:arrows-clockwise-bold w-3.5 h-3.5" />
                        </button>
                      </Form>
                      <Form method="post" onClick={(e) => e.stopPropagation()}>
                        <input type="hidden" name="intent" value="disconnect" />
                        <input type="hidden" name="connectorId" value={c.connectorId} />
                        <button type="submit" aria-label="Disconnect"
                          className="w-7 h-7 flex items-center justify-center rounded text-novaArc-elements-textSecondary hover:text-red-400 hover:bg-red-500/10 transition-colors">
                          <div className="i-ph:x-bold w-3.5 h-3.5" />
                        </button>
                      </Form>
                      <div className={classNames('w-4 h-4 text-novaArc-elements-textSecondary transition-transform', isExpanded ? 'rotate-180 i-ph:caret-up-bold' : 'i-ph:caret-down-bold')} />
                    </div>
                  </div>

                  {/* Tools list */}
                  {isExpanded && c.tools.length > 0 && (
                    <div className="border-t border-novaArc-elements-borderColor px-4 py-3">
                      <p className="text-xs font-medium text-novaArc-elements-textSecondary mb-2">Tools</p>
                      <div className="flex flex-wrap gap-1.5">
                        {c.tools.map((tool) => (
                          <span key={tool.name}
                            className={classNames(
                              'text-[10px] font-mono px-2 py-1 rounded border',
                              tool.enabled
                                ? 'border-accent/30 bg-accent/10 text-accent'
                                : 'border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary line-through',
                            )}>
                            {tool.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
