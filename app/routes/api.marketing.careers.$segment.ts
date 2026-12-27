/**
 * GET  /api/marketing/careers/content     — culture/values/perks hero
 * GET  /api/marketing/careers/jobs        — open positions (DB → static fallback)
 * GET  /api/marketing/careers/departments — department list (DB-derived → static fallback)
 * POST /api/marketing/careers/interest    — capture career interest lead
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, errorResponse, newId, queryMany, stringifyJson } from '~/lib/db/client';
import { rateLimit, getClientIp } from '~/lib/middleware/rateLimit';

const CONTENT = {
  hero: {
    title: 'Build the future of AI-assisted development',
    subtitle: 'We\'re a remote-first team building tools that help developers ship faster with AI.',
  },
  values: [
    { id: 'v1', title: 'Speed without sacrifice', body: 'We move fast but we own quality.' },
    { id: 'v2', title: 'Radical transparency',    body: 'We share context, not just conclusions.' },
    { id: 'v3', title: 'User obsession',          body: 'Every decision starts with the developer experience.' },
    { id: 'v4', title: 'Async by default',        body: 'Deep work is a superpower. We protect it.' },
  ],
  perks: [
    { id: 'health',    title: 'Health, dental, and vision',    region: 'global' },
    { id: 'remote',    title: 'Remote-first work',             region: 'global' },
    { id: 'equity',    title: 'Competitive equity',            region: 'global' },
    { id: 'learning',  title: 'Learning and development budget', region: 'global' },
    { id: 'retreat',   title: 'Annual company retreat',        region: 'global' },
    { id: 'hardware',  title: 'Hardware setup stipend',        region: 'global' },
  ],
};

const DEPARTMENTS = [
  { id: 'cx',      label: 'Customer Experience', displayOrder: 1 },
  { id: 'eng',     label: 'Engineering',          displayOrder: 2 },
  { id: 'mkt',     label: 'Marketing',            displayOrder: 3 },
  { id: 'sales',   label: 'Sales',                displayOrder: 4 },
];

const JOBS = [
  { id: 'j1', title: 'Senior Full-Stack Engineer',  department: 'eng',   location: 'Remote', type: 'full-time' },
  { id: 'j2', title: 'AI Platform Engineer',         department: 'eng',   location: 'Remote', type: 'full-time' },
  { id: 'j3', title: 'Enterprise Account Executive', department: 'sales', location: 'Remote', type: 'full-time' },
  { id: 'j4', title: 'Customer Success Manager',     department: 'cx',    location: 'Remote', type: 'full-time' },
  { id: 'j5', title: 'Content Marketing Manager',    department: 'mkt',   location: 'Remote', type: 'full-time' },
];

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const url = new URL(request.url);
  const segment = url.pathname.split('/').pop();

  if (segment === 'content') {
    return new Response(JSON.stringify(CONTENT), {
      status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
    });
  }

  if (segment === 'jobs') {
    const dept = url.searchParams.get('department');
    try {
      // Try to read from DB (cms_jobs table created by admin.content.careers page)
      const dbJobs = await queryMany<{
        id: string; title: string; department: string;
        location: string; employment_type: string; apply_url: string; display_order: number;
      }>(
        env.DB,
        `SELECT id, title, department, location, employment_type, apply_url, display_order
         FROM cms_jobs
         WHERE is_active = 1
         ${dept ? 'AND department = ?' : ''}
         ORDER BY display_order ASC, created_at DESC`,
        ...(dept ? [dept] : []),
      );

      if (dbJobs.length > 0) {
        // Normalise to public-facing shape
        const items = dbJobs.map((j) => ({
          jobId: j.id,
          title: j.title,
          department: j.department,
          location: j.location,
          employmentType: j.employment_type,
          applyUrl: j.apply_url || null,
        }));
        return new Response(JSON.stringify({ items, total: items.length, source: 'db' }), {
          status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' },
        });
      }
    } catch {
      // DB unavailable or table not created yet — fall through to static
    }

    // Static fallback
    const raw = dept ? JOBS.filter((j) => j.department === dept) : JOBS;
    const items = raw.map((j) => ({ jobId: j.id, title: j.title, department: j.department, location: j.location, employmentType: j.type, applyUrl: null }));
    return new Response(JSON.stringify({ items, total: items.length, source: 'static' }), {
      status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' },
    });
  }

  if (segment === 'departments') {
    try {
      const dbDepts = await queryMany<{ department: string; cnt: number }>(
        env.DB,
        `SELECT department, COUNT(*) as cnt FROM cms_jobs WHERE is_active = 1 GROUP BY department ORDER BY department`,
      );
      if (dbDepts.length > 0) {
        const items = dbDepts.map((d, i) => ({
          id: d.department.toLowerCase().replace(/\s+/g, '-'),
          label: d.department,
          displayOrder: i + 1,
        }));
        return new Response(JSON.stringify({ items }), {
          status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' },
        });
      }
    } catch {
      // fall through
    }
    return new Response(JSON.stringify({ items: DEPARTMENTS }), {
      status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
    });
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
    await rateLimit(env.SESSIONS, 'careers_lead', ip, { max: 3, windowSecs: 300 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const body = await request
    .json<{ email: string; name?: string; department?: string; linkedIn?: string; message?: string }>()
    .catch(() => null);

  if (!body?.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
    return errorResponse('validation_error', 'A valid email is required', 400, requestId);
  }

  const leadId = newId('ml');
  await execute(
    env.DB,
    `INSERT INTO marketing_leads (id, type, email, payload_json, source_page, status, created_at)
     VALUES (?, 'careers_interest', ?, ?, '/careers', 'new', datetime('now'))`,
    leadId, body.email.toLowerCase(),
    stringifyJson({ name: body.name, department: body.department, linkedIn: body.linkedIn, message: body.message }),
  );

  return new Response(JSON.stringify({ submitted: true, leadId }), {
    status: 201, headers: { 'Content-Type': 'application/json' },
  });
}
