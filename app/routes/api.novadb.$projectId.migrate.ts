/**
 * POST /api/novadb/:projectId/migrate
 *
 * DDL migration proxy for NovaArc Database (Turso-backed).
 * Allows CREATE TABLE, CREATE INDEX, INSERT (seed data), DROP TABLE IF EXISTS.
 * Used by the AI on first connection to set up the database schema.
 *
 * Authorization: Bearer nva_xxx (anon key only — NOT user JWT)
 * This ensures only server-side / AI-driven operations can modify the schema.
 *
 * Request body: { sql: string }
 * Supports multiple statements separated by semicolons.
 * All statements run in a single transaction — any failure rolls back the batch.
 */
import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { tursoExecute, tursoExecuteBatch, type TursoResult } from '~/lib/turso';

interface NovaDbConfig {
  anonKey: string;
  tursoUrl: string;
  tursoToken: string;
}

// Allowlist of SQL verbs permitted in the migrate endpoint.
// SELECT, UPDATE, DELETE, bare DROP TABLE (without IF EXISTS), ALTER, ATTACH are blocked.
// This prevents clients from using the anon key to read or destroy arbitrary data.
const ALLOWED_MIGRATE_PATTERN =
  /^\s*(CREATE\s+(TABLE|UNIQUE\s+INDEX|INDEX)|INSERT(\s+OR\s+(IGNORE|REPLACE))?|DROP\s+TABLE\s+IF\s+EXISTS)\s/i;

export async function action({ request, params, context }: ActionFunctionArgs) {
  if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });

  const env = context.cloudflare.env;
  const projectId = params.projectId;
  if (!projectId) return new Response('missing projectId', { status: 400 });

  // Load config
  const obj = await env.R2.get(`projects/${projectId}/novadb.json`);
  if (!obj) return new Response('NovaArc Database not connected', { status: 404 });
  const config = await obj.json<NovaDbConfig>();

  // Verify anon key (not user JWT — DDL requires elevated access)
  const authHeader = request.headers.get('Authorization');
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token || token !== config.anonKey) {
    return new Response('Unauthorized — migrate requires the anon key', { status: 401 });
  }

  // Parse body
  const body = await request.json<{ sql?: string }>().catch(() => null);
  if (!body?.sql) return new Response('sql is required', { status: 400 });

  const sql = body.sql.trim();

  // Split on semicolons to support multiple statements
  const statements = sql
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);

  if (statements.length === 0) return Response.json({ ok: true, count: 0 });

  // Validate every statement against the allowlist before touching the DB (#8)
  const blocked: string[] = [];
  statements.forEach((s, i) => {
    if (!ALLOWED_MIGRATE_PATTERN.test(s)) {
      blocked.push(`Statement ${i + 1} is not allowed in migrate: ${s.slice(0, 80)}`);
    }
  });
  if (blocked.length > 0) {
    return new Response(
      `Forbidden — migrate only allows CREATE TABLE, CREATE INDEX, INSERT, DROP TABLE IF EXISTS:\n${blocked.join('\n')}`,
      { status: 403 },
    );
  }

  // Execute all statements atomically — any failure rolls back the entire batch (#10)
  try {
    await tursoExecuteBatch(
      config.tursoUrl,
      config.tursoToken,
      statements.map((s) => ({ sql: s })),
    );
  } catch (e) {
    return new Response(`Migration failed: ${e instanceof Error ? e.message : String(e)}`, { status: 400 });
  }

  // After migration, extract table names and update novadb.json
  try {
    const tableResult = await tursoExecute(
      config.tursoUrl,
      config.tursoToken,
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    );

    const tableNames = tableResult.rows
      .map((row) => (row[0] as { value?: string })?.value ?? String(row[0]))
      .filter(Boolean);

    // Update R2 config with discovered tables
    const fullObj = await env.R2.get(`projects/${projectId}/novadb.json`);
    if (fullObj) {
      const fullConfig = await fullObj.json<Record<string, unknown>>();
      fullConfig.tables = tableNames;
      await env.R2.put(
        `projects/${projectId}/novadb.json`,
        JSON.stringify(fullConfig),
        { httpMetadata: { contentType: 'application/json' } },
      );
    }
  } catch {
    // Non-fatal — table list update failure is cosmetic
  }

  return Response.json({ ok: true, count: statements.length });
}
