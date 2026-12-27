/**
 * GET  /api/help/categories — static help categories
 * GET  /api/help/search     — search help articles (static)
 * POST /api/help/feedback   — record doc feedback (auth optional)
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, errorResponse, newId } from '~/lib/db/client';
import { getAuthUser } from '~/lib/middleware/auth';
import { rateLimit, getClientIp } from '~/lib/middleware/rateLimit';

const CATEGORIES = [
  {
    id: 'getting-started',
    title: 'Getting started',
    description: 'Create your first project and learn the basics',
    articleCount: 8,
  },
  {
    id: 'projects',
    title: 'Projects',
    description: 'Managing, sharing, and collaborating on projects',
    articleCount: 12,
  },
  {
    id: 'account-billing',
    title: 'Account & Billing',
    description: 'Subscriptions, tokens, invoices, and account settings',
    articleCount: 10,
  },
  {
    id: 'connectors',
    title: 'Connectors & Integrations',
    description: 'MCP connectors, app integrations, and OAuth setup',
    articleCount: 7,
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    description: 'Common errors, debugging, and known issues',
    articleCount: 9,
  },
];

// Simple static article index for search
const ARTICLES = [
  { id: 'gs-01', categoryId: 'getting-started', title: 'Create your first project', excerpt: 'Learn how to create a new project from the home screen.' },
  { id: 'gs-02', categoryId: 'getting-started', title: 'Using the AI composer',      excerpt: 'How to prompt NovaArc AI and get code generated instantly.' },
  { id: 'gs-03', categoryId: 'getting-started', title: 'Understanding tokens',       excerpt: 'What are tokens and how are they consumed?' },
  { id: 'p-01',  categoryId: 'projects',         title: 'Share a project',            excerpt: 'Invite collaborators via link or email.' },
  { id: 'p-02',  categoryId: 'projects',         title: 'Archive and restore',        excerpt: 'How to archive a project and later restore it.' },
  { id: 'p-03',  categoryId: 'projects',         title: 'Transfer project ownership', excerpt: 'Step-by-step guide to transferring a project to another user.' },
  { id: 'ab-01', categoryId: 'account-billing',  title: 'Upgrade your plan',          excerpt: 'How to upgrade from Free to Pro or Teams.' },
  { id: 'ab-02', categoryId: 'account-billing',  title: 'Cancel subscription',        excerpt: 'How to cancel or downgrade your subscription.' },
  { id: 'cn-01', categoryId: 'connectors',       title: 'Connect GitHub',             excerpt: 'Link your GitHub account to access repositories in NovaArc.' },
  { id: 'ts-01', categoryId: 'troubleshooting',  title: 'AI not responding',          excerpt: 'Steps to diagnose when the AI composer stops responding.' },
  { id: 'ts-02', categoryId: 'troubleshooting',  title: 'Token limit exceeded',       excerpt: 'What happens when you hit your monthly token quota.' },
];

export async function loader({ request, context }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const segment = url.pathname.split('/').pop();

  if (segment === 'categories') {
    return new Response(JSON.stringify({ categories: CATEGORIES }), {
      status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
    });
  }

  if (segment === 'search') {
    const q = (url.searchParams.get('q') ?? '').toLowerCase().trim();
    const categoryId = url.searchParams.get('category');
    let results = ARTICLES;
    if (categoryId) {
      results = results.filter((a) => a.categoryId === categoryId);
    }
    if (q) {
      results = results.filter(
        (a) => a.title.toLowerCase().includes(q) || a.excerpt.toLowerCase().includes(q),
      );
    }
    return new Response(
      JSON.stringify({ results, total: results.length, query: q }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }

  return new Response(JSON.stringify({ error: { code: 'not_found' } }), {
    status: 404, headers: { 'Content-Type': 'application/json' },
  });
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  try {
    await rateLimit(env.SESSIONS, 'help_feedback', ip, { max: 10, windowSecs: 60 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const user = await getAuthUser(request, env, requestId);

  const body = await request
    .json<{ docId: string; helpful: boolean; comment?: string }>()
    .catch(() => null);

  if (!body?.docId || typeof body.helpful !== 'boolean') {
    return errorResponse('invalid_payload', 'docId and helpful (boolean) are required', 400, requestId);
  }

  if (body.comment && body.comment.length > 1000) {
    return errorResponse('validation_error', 'comment must be ≤ 1000 characters', 400, requestId);
  }

  const feedbackId = newId('hf');
  await execute(
    env.DB,
    `INSERT INTO help_feedback (id, user_id, doc_id, helpful, comment, created_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))`,
    feedbackId, user?.id ?? null, body.docId, body.helpful ? 1 : 0, body.comment ?? null,
  );

  return new Response(JSON.stringify({ submitted: true }), {
    status: 201, headers: { 'Content-Type': 'application/json' },
  });
}
