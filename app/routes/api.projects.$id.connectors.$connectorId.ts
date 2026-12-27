/**
 * PATCH /api/projects/:id/connectors/:connectorId — enable/disable a connector override for a project
 * GET   /api/projects/:id/connectors/:connectorId — get override settings for a connector in a project
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, parseJson, stringifyJson } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

async function checkProjectAccess(
  db: D1Database,
  projectId: string,
  userId: string,
): Promise<{ found: boolean; role: string | null }> {
  const row = await queryOne<{ role: string }>(
    db,
    `SELECT pm.role FROM projects p
     LEFT JOIN project_memberships pm ON pm.project_id = p.id AND pm.user_id = ?
     WHERE p.id = ? AND (p.owner_user_id = ? OR pm.user_id = ?)`,
    userId, projectId, userId, userId,
  );
  return { found: Boolean(row), role: row?.role ?? null };
}

export async function loader({ request, params, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id: projectId, connectorId } = params;
  if (!projectId || !connectorId) return errorResponse('not_found', 'Not found', 404, requestId);
  const access = await checkProjectAccess(env.DB, projectId, user.id);
  if (!access.found) {
    return errorResponse('not_found', 'Project not found or access denied', 404, requestId);
  }

  const override = await queryOne<{
    enabled: number;
    tools_override_json: string | null;
    created_at: string;
    updated_at: string;
  }>(
    env.DB,
    `SELECT enabled, tools_override_json, created_at, updated_at
     FROM project_connector_overrides WHERE project_id = ? AND connector_id = ?`,
    projectId, connectorId,
  );

  return new Response(
    JSON.stringify({
      connectorId,
      projectId,
      enabled: override ? Boolean(override.enabled) : true, // default enabled
      toolsOverride: parseJson(override?.tools_override_json ?? null, null),
      createdAt: override?.created_at ?? null,
      updatedAt: override?.updated_at ?? null,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  if (request.method.toUpperCase() !== 'PATCH') {
    return errorResponse('method_not_allowed', 'Use PATCH', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id: projectId, connectorId } = params;
  if (!projectId || !connectorId) return errorResponse('not_found', 'Not found', 404, requestId);
  const access = await checkProjectAccess(env.DB, projectId, user.id);
  if (!access.found) {
    return errorResponse('not_found', 'Project not found or access denied', 404, requestId);
  }

  const body = await request
    .json<{ enabled?: boolean; toolsOverride?: object[] | null }>()
    .catch(() => null);

  if (!body) {
    return errorResponse('invalid_payload', 'Invalid JSON body', 400, requestId);
  }

  await execute(
    env.DB,
    `INSERT INTO project_connector_overrides (project_id, connector_id, enabled, tools_override_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
     ON CONFLICT(project_id, connector_id) DO UPDATE SET
       enabled = CASE WHEN ? IS NOT NULL THEN ? ELSE enabled END,
       tools_override_json = CASE WHEN ? IS NOT NULL THEN ? ELSE tools_override_json END,
       updated_at = datetime('now')`,
    projectId, connectorId,
    body.enabled !== undefined ? (body.enabled ? 1 : 0) : 1,
    body.toolsOverride !== undefined ? stringifyJson(body.toolsOverride) : null,
    body.enabled !== undefined ? 1 : null,
    body.enabled !== undefined ? (body.enabled ? 1 : 0) : 0,
    body.toolsOverride !== undefined ? 1 : null,
    body.toolsOverride !== undefined ? stringifyJson(body.toolsOverride) : null,
  );

  return new Response(JSON.stringify({ updated: true }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
