/**
 * POST /api/novadb/:projectId/query
 *
 * SQL query proxy for NovaArc Database (Turso-backed).
 * Accepts SELECT / INSERT / UPDATE / DELETE — blocks DDL (use /migrate for schema setup).
 *
 * Authorization:
 *  - Bearer nva_xxx  (anon key — for public/server operations)
 *  - Bearer <jwt>    (user JWT — scoped to this project)
 *
 * Request body: { sql: string, params?: unknown[] }
 * Response: { rows: Record<string, unknown>[], affected_row_count: number, last_insert_rowid: number | null }
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { parseRows, toTursoArg, tursoExecute, verifyJwt } from '~/lib/turso';

interface NovaDbConfig {
  anonKey: string;
  tursoUrl: string;
  tursoToken: string;
}

// DDL keywords that are blocked in the query endpoint (use /migrate instead)
const DDL_PATTERN = /^\s*(CREATE|DROP|ALTER|PRAGMA|ATTACH|DETACH)\s/i;

export async function action({ request, params, context }: ActionFunctionArgs) {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });

  const env = context.cloudflare.env;
  const projectId = params.projectId;
  if (!projectId) return new Response('missing projectId', { status: 400 });

  // Load config
  const obj = await env.R2.get(`projects/${projectId}/novadb.json`);
  if (!obj) return new Response('NovaArc Database not connected', { status: 404 });
  const config = await obj.json<NovaDbConfig>();

  // Verify authorization
  const authHeader = request.headers.get('Authorization');
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return new Response('Unauthorized', { status: 401 });

  const isAnonKey = token === config.anonKey;
  const jwtSecret = env.NOVADB_JWT_SECRET;
  const isValidJwt =
    !isAnonKey && jwtSecret
      ? (await verifyJwt(token, `${jwtSecret}:${projectId}`)) !== null
      : false;

  if (!isAnonKey && !isValidJwt) {
    return new Response('Unauthorized', { status: 401 });
  }

  // Parse body
  const body = await request.json<{ sql?: string; params?: unknown[] }>().catch(() => null);
  if (!body?.sql) return new Response('sql is required', { status: 400 });

  const sql = body.sql.trim();
  const sqlParams = body.params ?? [];

  // Block DDL — use /migrate for schema changes
  if (DDL_PATTERN.test(sql)) {
    return new Response(
      'DDL statements (CREATE, DROP, ALTER) are not allowed in the query endpoint. Use the migrate endpoint for schema changes.',
      { status: 403 },
    );
  }

  // Execute via Turso
  try {
    const result = await tursoExecute(config.tursoUrl, config.tursoToken, sql, sqlParams);

    return Response.json({
      rows: parseRows(result),
      affected_row_count: result.affected_row_count,
      // Coerce to number so callers get a JS number, not a string (#11)
      last_insert_rowid: result.last_insert_rowid !== null ? Number(result.last_insert_rowid) : null,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Distinguish SQL errors (400) from Turso connectivity issues (502)
    if (msg.startsWith('Turso ')) {
      return new Response(`Database error: ${msg}`, { status: 502 });
    }
    return new Response(`SQL error: ${msg}`, { status: 400 });
  }
}
