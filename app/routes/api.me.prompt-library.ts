/**
 * GET  /api/me/prompt-library — list user's saved prompts
 * POST /api/me/prompt-library — create a new prompt
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, queryMany, newId } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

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
    id: string;
    title: string;
    content: string;
    created_at: string;
    updated_at: string;
  }>(
    env.DB,
    `SELECT id, title, content, created_at, updated_at
     FROM prompt_library WHERE user_id = ?
     ORDER BY created_at DESC LIMIT 100`,
    user.id,
  );

  return new Response(JSON.stringify({ prompts: rows }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  let body: { title?: string; content?: string };
  try {
    body = await request.json();
  } catch {
    return new Response('Bad Request', { status: 400 });
  }

  const title = (body.title ?? '').trim();
  const content = (body.content ?? '').trim();

  if (!title || !content) {
    return new Response(JSON.stringify({ error: 'title and content are required' }), {
      status: 422,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (title.length > 200) {
    return new Response(JSON.stringify({ error: 'title must be 200 characters or fewer' }), {
      status: 422,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (content.length > 10_000) {
    return new Response(JSON.stringify({ error: 'content must be 10,000 characters or fewer' }), {
      status: 422,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const id = newId('prompt');
  const now = new Date().toISOString();

  await execute(
    env.DB,
    `INSERT INTO prompt_library (id, user_id, title, content, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    id, user.id, title, content, now, now,
  );

  return new Response(JSON.stringify({ id, title, content, created_at: now, updated_at: now }), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  });
}
