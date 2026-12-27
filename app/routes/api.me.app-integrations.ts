/**
 * GET /api/me/app-integrations — list all integration providers and their connection status
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

interface ProviderMeta {
  provider: string;
  displayName: string;
  description: string;
  canConnect: boolean;
}

const KNOWN_PROVIDERS: ProviderMeta[] = [
  { provider: 'github',   displayName: 'GitHub',   description: 'Access repositories and automate GitHub workflows', canConnect: true },
  { provider: 'notion',   displayName: 'Notion',   description: 'Read and write Notion databases and pages',        canConnect: true },
  { provider: 'figma',    displayName: 'Figma',    description: 'Import and inspect Figma designs',                canConnect: true },
  { provider: 'supabase', displayName: 'Supabase', description: 'Connect to your Supabase project',               canConnect: true },
  { provider: 'netlify',  displayName: 'Netlify',  description: 'Deploy and manage Netlify sites',                canConnect: true },
  { provider: 'linear',   displayName: 'Linear',   description: 'Create and track Linear issues',                 canConnect: true },
  { provider: 'slack',    displayName: 'Slack',    description: 'Send messages and read channels from Slack',     canConnect: true },
  { provider: 'jira',     displayName: 'Jira',     description: 'Manage Jira issues and projects',               canConnect: true },
];

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const rows = await queryMany<{
    provider: string;
    status: string;
    account_label: string | null;
    scopes_json: string | null;
    can_connect: number;
    status_detail: string | null;
    connected_at: string | null;
    updated_at: string;
  }>(
    env.DB,
    `SELECT provider, status, account_label, scopes_json, can_connect, status_detail, connected_at, updated_at
     FROM app_integrations WHERE user_id = ?`,
    user.id,
  );

  const connectedMap = new Map(rows.map((r) => [r.provider, r]));

  const items = KNOWN_PROVIDERS.map((p) => {
    const row = connectedMap.get(p.provider);
    return {
      provider: p.provider,
      displayName: p.displayName,
      description: p.description,
      canConnect: p.canConnect,
      status: row?.status ?? 'disconnected',
      accountLabel: row?.account_label ?? null,
      statusDetail: row?.status_detail ?? null,
      connectedAt: row?.connected_at ?? null,
      updatedAt: row?.updated_at ?? null,
      scopes: row?.scopes_json ? JSON.parse(row.scopes_json) : [],
    };
  });

  return new Response(JSON.stringify({ items }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
