/**
 * GET /api/projects/:id/analytics
 *
 * Returns aggregated metrics for a project:
 * - checkpoints count + last checkpoint date
 * - deploys count + last deploy date + 5 most recent deploys
 * - env vars count
 * - files count (from R2)
 * - token usage for the project (sum from token_events associated with user)
 *
 * Owner only.
 */
import { type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne, queryMany } from '~/lib/db/client';

async function verifyOwner(env: Env, userId: string, projectId: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>(
    env.DB,
    "SELECT id FROM projects WHERE id = ? AND owner_user_id = ? AND status != 'deleted'",
    projectId,
    userId,
  );
  return row !== null;
}

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  if (request.method !== 'GET') return new Response('method not allowed', { status: 405 });

  const env = context.cloudflare.env;

  let user: { id: string };
  try {
    user = await requireAuth(request, env);
  } catch (r) {
    return r as Response;
  }

  const projectId = params.id;
  if (!projectId) return new Response('missing id', { status: 400 });
  if (!(await verifyOwner(env, user.id, projectId))) return new Response('not found', { status: 404 });

  // Run all queries in parallel
  const [
    checkpointRow,
    lastCheckpoint,
    deployRow,
    lastDeploy,
    recentDeploys,
    envVarRow,
  ] = await Promise.all([
    // Total checkpoints
    queryOne<{ count: number }>(
      env.DB,
      'SELECT COUNT(*) as count FROM project_checkpoints WHERE project_id = ?',
      projectId,
    ),
    // Last checkpoint
    queryOne<{ created_at: string; label: string }>(
      env.DB,
      'SELECT created_at, label FROM project_checkpoints WHERE project_id = ? ORDER BY created_at DESC LIMIT 1',
      projectId,
    ),
    // Total deploys
    queryOne<{ count: number }>(
      env.DB,
      'SELECT COUNT(*) as count FROM project_deploys WHERE project_id = ?',
      projectId,
    ),
    // Last deploy
    queryOne<{ created_at: string; site_url: string }>(
      env.DB,
      'SELECT created_at, site_url FROM project_deploys WHERE project_id = ? ORDER BY created_at DESC LIMIT 1',
      projectId,
    ),
    // Recent 5 deploys
    queryMany<{ id: string; site_url: string; created_at: string }>(
      env.DB,
      'SELECT id, site_url, created_at FROM project_deploys WHERE project_id = ? ORDER BY created_at DESC LIMIT 5',
      projectId,
    ),
    // Env var count
    queryOne<{ count: number }>(
      env.DB,
      'SELECT COUNT(*) as count FROM project_env_vars WHERE project_id = ?',
      projectId,
    ),
  ]);

  // Files count from R2 (best-effort)
  let filesCount = 0;
  try {
    const obj = await env.R2.get(`projects/${projectId}/files.json`);
    if (obj) {
      const files = await obj.json<Record<string, string>>();
      const SKIP = ['/node_modules/', '/.git/', '/dist/', '/.next/', '/build/'];
      filesCount = Object.keys(files).filter((p) => !SKIP.some((s) => p.includes(s))).length;
    }
  } catch {
    // non-fatal
  }

  // Check Supabase connection
  let supabaseConnected = false;
  try {
    const sbObj = await env.R2.get(`projects/${projectId}/supabase.json`);
    supabaseConnected = sbObj !== null;
  } catch {
    // non-fatal
  }

  return Response.json({
    checkpoints: checkpointRow?.count ?? 0,
    lastCheckpointAt: lastCheckpoint?.created_at ?? null,
    lastCheckpointLabel: lastCheckpoint?.label ?? null,
    deploys: deployRow?.count ?? 0,
    lastDeployAt: lastDeploy?.created_at ?? null,
    lastDeployUrl: lastDeploy?.site_url ?? null,
    recentDeploys,
    envVarCount: envVarRow?.count ?? 0,
    filesCount,
    supabaseConnected,
  });
}
