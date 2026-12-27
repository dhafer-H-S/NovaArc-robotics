import { json, type LoaderFunctionArgs } from '@remix-run/cloudflare';

/**
 * GET /api/health — lightweight Pages health probe.
 * Returns 200 JSON when the edge worker is alive and D1 responds.
 */
export async function loader({ context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  let dbOk = false;
  try {
    const row = await env.DB.prepare('SELECT 1 AS n').first<{ n: number }>();
    dbOk = row?.n === 1;
  } catch {
    dbOk = false;
  }

  return json(
    {
      ok: dbOk,
      service: 'nova-arc-pages',
      ts: Date.now(),
      db: dbOk ? 'ok' : 'unreachable',
    },
    { status: dbOk ? 200 : 503 },
  );
}
