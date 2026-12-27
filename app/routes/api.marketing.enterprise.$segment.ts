/**
 * GET  /api/marketing/enterprise/content  — hero/sections/testimonials static content
 * GET  /api/marketing/enterprise/reps     — enterprise sales reps list
 * GET  /api/marketing/enterprise/metrics  — metrics cards
 * POST /api/marketing/leads/enterprise-demo — capture enterprise demo lead
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, errorResponse, newId, stringifyJson } from '~/lib/db/client';
import { rateLimit, getClientIp } from '~/lib/middleware/rateLimit';

const CONTENT = {
  hero: {
    title: 'AI-powered development for modern teams',
    subtitle: 'NovaArc Enterprise gives your org unlimited AI development power, full audit trails, and dedicated support.',
    ctaLabel: 'Book a demo',
  },
  sections: [
    { id: 'security',    title: 'Enterprise-grade security', body: 'SOC 2 Type II ready. SAML SSO, audit logs, and role-based access.' },
    { id: 'scale',       title: 'Built to scale',           body: 'Unlimited team seats, priority compute, and dedicated Cloudflare edge regions.' },
    { id: 'compliance',  title: 'Compliance-ready',         body: 'Data residency controls, retention policies, and eDiscovery support.' },
    { id: 'support',     title: 'White-glove support',      body: '24/7 dedicated Slack channel, onboarding workshops, and a named CSM.' },
  ],
  testimonials: [
    { id: 't1', quote: 'NovaArc cut our frontend delivery time in half.', author: 'Sarah K.', company: 'Acme Corp', role: 'VP Engineering' },
    { id: 't2', quote: 'The AI context is unlike anything we\'ve seen.', author: 'James R.', company: 'TechFlow', role: 'CTO' },
  ],
};

const REPS = [
  { repId: 'rep_mason',  name: 'Mason', title: 'Enterprise Account Executive', calendlyUrl: 'https://cal.novaarc.dev/mason' },
  { repId: 'rep_joe',    name: 'Joe',   title: 'Enterprise Account Executive', calendlyUrl: 'https://cal.novaarc.dev/joe' },
  { repId: 'rep_angelo', name: 'Angelo', title: 'Solutions Engineer',          calendlyUrl: 'https://cal.novaarc.dev/angelo' },
];

const METRICS = [
  { label: '10×',    description: 'Faster feature delivery' },
  { label: '99.99%', description: 'Platform uptime SLA' },
  { label: '< 50ms', description: 'Median AI response latency' },
  { label: '500+',   description: 'Enterprise customers worldwide' },
];

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const segment = url.pathname.split('/').pop();

  if (segment === 'content') {
    return new Response(JSON.stringify(CONTENT), {
      status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
    });
  }
  if (segment === 'reps') {
    return new Response(JSON.stringify({ reps: REPS }), {
      status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
    });
  }
  if (segment === 'metrics') {
    return new Response(JSON.stringify({ metrics: METRICS }), {
      status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
    });
  }

  return new Response(JSON.stringify({ error: { code: 'not_found', message: 'Not found' } }), {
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
    await rateLimit(env.SESSIONS, 'enterprise_lead', ip, { max: 5, windowSecs: 60 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const body = await request
    .json<{
      email: string;
      name?: string;
      company?: string;
      teamSize?: string;
      repId?: string;
      message?: string;
      sourcePage?: string;
    }>()
    .catch(() => null);

  if (!body?.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) {
    return errorResponse('validation_error', 'A valid email is required', 400, requestId);
  }

  const leadId = newId('ml');
  await execute(
    env.DB,
    `INSERT INTO marketing_leads (id, type, email, payload_json, source_page, status, created_at)
     VALUES (?, 'enterprise_demo', ?, ?, ?, 'new', datetime('now'))`,
    leadId, body.email.toLowerCase(),
    stringifyJson({ name: body.name, company: body.company, teamSize: body.teamSize, repId: body.repId, message: body.message }),
    body.sourcePage ?? '/enterprise',
  );

  return new Response(JSON.stringify({ submitted: true, leadId }), {
    status: 201, headers: { 'Content-Type': 'application/json' },
  });
}
