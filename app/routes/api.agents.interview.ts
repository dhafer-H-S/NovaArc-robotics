/**
 * POST /api/agents/interview  — AI-assisted agent design
 *
 * Body: { purpose: string }
 * Returns: { suggestion: { name, avatar, description, skills[], instructions } }
 *
 * Used by the creation wizard to pre-fill skills + instructions from the user's
 * stated purpose. Always returns a usable suggestion (deterministic fallback).
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { runAgentInterview } from '~/lib/agents/interview';

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  try {
    await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  let body: { purpose?: string };
  try {
    body = await request.json();
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  const purpose = (body.purpose || '').trim();
  if (!purpose) {
    return new Response('purpose is required', { status: 400 });
  }

  const suggestion = await runAgentInterview(env, purpose);
  return Response.json({ suggestion });
}
