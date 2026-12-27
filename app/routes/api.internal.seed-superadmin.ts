/**
 * POST /api/v1/internal/seed-superadmin
 *
 * One-time bootstrap endpoint.
 * Reads SUPERADMIN_EMAIL + SUPERADMIN_PASSWORD_HASH Wrangler secrets
 * and upserts the superadmin record in D1, replacing the placeholder tokens
 * from migration 0002.
 *
 * Protected by a shared INTERNAL_TOKEN secret (set via wrangler secret put INTERNAL_TOKEN).
 * This route should be called ONCE after the first deployment.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { execute, errorResponse } from '~/lib/db/client';

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method !== 'POST') {
    return errorResponse('method_not_allowed', 'POST only', 405, requestId);
  }

  // Simple shared secret gate — must be set as a Wrangler secret
  const authHeader = request.headers.get('Authorization') ?? '';
  const internalToken = (env as any).INTERNAL_TOKEN as string | undefined;
  if (!internalToken || authHeader !== `Bearer ${internalToken}`) {
    return errorResponse('unauthorized', 'Invalid internal token', 401, requestId);
  }

  const superadminEmail = env.SUPERADMIN_EMAIL;
  const superadminHash = env.SUPERADMIN_PASSWORD_HASH;

  if (!superadminEmail || !superadminHash) {
    return errorResponse(
      'missing_secrets',
      'SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD_HASH must be set as Wrangler secrets',
      500,
      requestId,
    );
  }

  // Upsert the superadmin record
  await execute(
    env.DB,
    `UPDATE users
     SET email = ?, password_hash = ?, updated_at = datetime('now')
     WHERE id = 'usr_superadmin_01'`,
    superadminEmail,
    superadminHash,
  );

  // If the row didn't exist yet (fresh DB), insert it
  await execute(
    env.DB,
    `INSERT OR IGNORE INTO users
      (id, email, username, display_name, role, status, account_type, password_hash, created_at, updated_at)
     VALUES ('usr_superadmin_01', ?, 'superadmin', 'Super Admin', 'superadmin', 'active', 'standard', ?, datetime('now'), datetime('now'))`,
    superadminEmail,
    superadminHash,
  );

  return new Response(JSON.stringify({ ok: true, message: 'Superadmin seeded successfully' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
