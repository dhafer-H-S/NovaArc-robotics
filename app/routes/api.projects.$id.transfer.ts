/**
 * POST /api/projects/:id/transfer         — initiate a project ownership transfer
 * POST /api/projects/:id/transfer/validate — validate transfer preconditions without executing
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, newId, writeAuditEvent } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';
import { getClientIp } from '~/lib/middleware/rateLimit';

async function validateTransfer(
  db: D1Database,
  projectId: string,
  userId: string,
): Promise<{ ok: boolean; warnings: string[]; blockers: string[] }> {
  const warnings: string[] = [];
  const blockers: string[] = [];

  // Check for active custom domain
  const domain = await queryOne<{ id: string }>(
    db,
    `SELECT id FROM domains WHERE user_id = ? AND status = 'verified'`,
    userId,
  );
  if (domain) {
    warnings.push('Project has a verified custom domain — you will lose domain management after transfer.');
  }

  // Check for active GitHub integration
  const ghIntegration = await queryOne<{ id: string }>(
    db,
    `SELECT id FROM app_integrations WHERE user_id = ? AND provider = 'github' AND status = 'connected'`,
    userId,
  );
  if (ghIntegration) {
    warnings.push('Project uses a GitHub integration — the new owner must reconnect GitHub.');
  }

  // Check for pending transfer
  const pending = await queryOne<{ id: string }>(
    db,
    `SELECT id FROM transfers WHERE project_id = ? AND status = 'pending'`,
    projectId,
  );
  if (pending) {
    blockers.push('A transfer request is already pending for this project.');
  }

  return { ok: blockers.length === 0, warnings, blockers };
}

export async function action({ request, params, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const ip = getClientIp(request);
  const url = new URL(request.url);
  const isValidate = url.pathname.endsWith('/validate');

  if (request.method.toUpperCase() !== 'POST') {
    return errorResponse('method_not_allowed', 'Use POST', 405, requestId);
  }

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  const { id } = params;
  if (!id) return errorResponse('not_found', 'Not found', 404, requestId);
  const project = await queryOne<{ id: string; owner_id: string; name: string }>(
    env.DB,
    `SELECT id, owner_id, name FROM projects WHERE id = ?`,
    id,
  );
  if (!project) {
    return errorResponse('not_found', 'Project not found', 404, requestId);
  }
  if (project.owner_id !== user.id) {
    return errorResponse('forbidden', 'Only the owner can transfer the project', 403, requestId);
  }

  const body = await request
    .json<{ targetType: string; targetId: string }>()
    .catch(() => null);

  if (!body?.targetType || !body?.targetId) {
    return errorResponse('invalid_payload', 'targetType and targetId required', 400, requestId);
  }
  if (!['user', 'workspace'].includes(body.targetType)) {
    return errorResponse('validation_error', 'targetType must be user or workspace', 400, requestId);
  }

  const validation = await validateTransfer(env.DB, id!, user.id);

  if (isValidate) {
    return new Response(
      JSON.stringify({ ...validation }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }

  if (!validation.ok) {
    return new Response(
      JSON.stringify({ error: { code: 'transfer_blocked', blockers: validation.blockers }, requestId }),
      { status: 409, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const transferId = newId('tr');
  const inviteToken = nanoid(32);
  const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();

  await execute(
    env.DB,
    `INSERT INTO transfers
       (id, project_id, from_user_id, target_type, target_id, status, invite_token, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, datetime('now'), datetime('now'))`,
    transferId, id, user.id, body.targetType, body.targetId, inviteToken, expiresAt,
  );

  await writeAuditEvent({
    db: env.DB,
    actorUserId: user.id,
    entityType: 'project',
    entityId: id!,
    action: 'project.transfer_initiated',
    metadata: { targetType: body.targetType, targetId: body.targetId, transferId },
    ip,
  });

  return new Response(
    JSON.stringify({ transferId, warnings: validation.warnings, expiresAt }),
    { status: 201, headers: { 'Content-Type': 'application/json' } },
  );
}
