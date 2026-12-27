/**
 * GET /api/me/knowledge/versions — list knowledge version history (last 20)
 */
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryMany } from '~/lib/db/client';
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
    version: number;
    content: string;
    created_at: string;
  }>(
    env.DB,
    `SELECT id, version, content, created_at
     FROM knowledge_versions WHERE user_id = ?
     ORDER BY version DESC LIMIT 20`,
    user.id,
  );

  return new Response(
    JSON.stringify({
      items: rows.map((r) => ({
        id: r.id,
        version: r.version,
        preview: r.content.length > 120 ? `${r.content.slice(0, 120)}…` : r.content,
        createdAt: r.created_at,
      })),
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}
