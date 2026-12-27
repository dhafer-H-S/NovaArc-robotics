/**
 * GET /api/connectors/catalog — list built-in connector catalog
 * Public endpoint — no auth required (used in onboarding flows too).
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';

interface CatalogEntry {
  catalogKey: string;
  displayName: string;
  description: string;
  transport: string;
  authType: string;
  tags: string[];
  iconUrl: string | null;
}

const CATALOG: CatalogEntry[] = [
  {
    catalogKey: 'github',
    displayName: 'GitHub',
    description: 'Access repositories, issues, PRs, and code search',
    transport: 'http',
    authType: 'bearer',
    tags: ['version-control', 'code'],
    iconUrl: null,
  },
  {
    catalogKey: 'notion',
    displayName: 'Notion',
    description: 'Read and write Notion pages and databases',
    transport: 'http',
    authType: 'bearer',
    tags: ['docs', 'productivity'],
    iconUrl: null,
  },
  {
    catalogKey: 'figma',
    displayName: 'Figma',
    description: 'Import and inspect Figma files and components',
    transport: 'http',
    authType: 'bearer',
    tags: ['design'],
    iconUrl: null,
  },
  {
    catalogKey: 'supabase',
    displayName: 'Supabase',
    description: 'Query and manage Supabase databases',
    transport: 'http',
    authType: 'bearer',
    tags: ['database', 'backend'],
    iconUrl: null,
  },
  {
    catalogKey: 'netlify',
    displayName: 'Netlify',
    description: 'Deploy, configure, and inspect Netlify sites',
    transport: 'http',
    authType: 'bearer',
    tags: ['deployment', 'hosting'],
    iconUrl: null,
  },
  {
    catalogKey: 'linear',
    displayName: 'Linear',
    description: 'Create, update, and track Linear issues',
    transport: 'http',
    authType: 'bearer',
    tags: ['project-management'],
    iconUrl: null,
  },
  {
    catalogKey: 'jira',
    displayName: 'Jira',
    description: 'Manage Jira issues, sprints, and boards',
    transport: 'http',
    authType: 'bearer',
    tags: ['project-management'],
    iconUrl: null,
  },
  {
    catalogKey: 'slack',
    displayName: 'Slack',
    description: 'Send messages and read channels from Slack',
    transport: 'http',
    authType: 'bearer',
    tags: ['communication'],
    iconUrl: null,
  },
  {
    catalogKey: 'custom',
    displayName: 'Custom MCP',
    description: 'Connect any MCP-compatible server by URL',
    transport: 'http',
    authType: 'none',
    tags: ['custom'],
    iconUrl: null,
  },
];

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const tag = url.searchParams.get('tag');
  const q   = url.searchParams.get('q')?.toLowerCase();

  let items = CATALOG;
  if (tag) {
    items = items.filter((c) => c.tags.includes(tag));
  }
  if (q) {
    items = items.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.tags.some((t) => t.includes(q)),
    );
  }

  return new Response(JSON.stringify({ items }), {
    status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
  });
}
