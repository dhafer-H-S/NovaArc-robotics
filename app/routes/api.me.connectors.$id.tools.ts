/**
 * PATCH /api/me/connectors/:id/tools — update enabled/disabled tools within a connector
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { queryOne, execute, errorResponse, parseJson, stringifyJson } from '~/lib/db/client';
import { requireAuth } from '~/lib/middleware/auth';

interface ToolEntry {
  name: string;
  enabled: boolean;
  description?: string;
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

  const { id } = params;
  if (!id) return errorResponse('not_found', 'Not found', 404, requestId);
  const connector = await queryOne<{ id: string; tools_json: string | null }>(
    env.DB,
    `SELECT id, tools_json FROM connectors WHERE id = ? AND user_id = ?`,
    id, user.id,
  );
  if (!connector) {
    return errorResponse('not_found', 'Connector not found', 404, requestId);
  }

  const body = await request
    .json<{ toolName: string; enabled: boolean } | { tools: ToolEntry[] }>()
    .catch(() => null);

  if (!body) {
    return errorResponse('invalid_payload', 'Invalid JSON body', 400, requestId);
  }

  const currentTools = parseJson<ToolEntry[]>(connector.tools_json, []);

  let updatedTools: ToolEntry[];

  if ('tools' in body && Array.isArray(body.tools)) {
    // Bulk replace
    updatedTools = body.tools;
  } else if ('toolName' in body && typeof body.toolName === 'string') {
    // Single toggle
    const idx = currentTools.findIndex((t) => t.name === body.toolName);
    if (idx === -1) {
      updatedTools = [...currentTools, { name: body.toolName, enabled: body.enabled }];
    } else {
      updatedTools = currentTools.map((t, i) =>
        i === idx ? { ...t, enabled: body.enabled } : t,
      );
    }
  } else {
    return errorResponse('invalid_payload', 'Provide toolName+enabled or tools[]', 400, requestId);
  }

  await execute(
    env.DB,
    `UPDATE connectors SET tools_json = ?, updated_at = datetime('now') WHERE id = ?`,
    stringifyJson(updatedTools), id,
  );

  return new Response(JSON.stringify({ updated: true, toolCount: updatedTools.length }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}
