/**
 * api.design-systems.ts
 * GET  /api/design-systems          — list all design systems (no content, for picker UI)
 * PATCH /api/design-systems/project/:id — set project's active design system
 */
import { json } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryMany, queryOne, execute } from '~/lib/db/client';

// ── GET: list all design systems ──────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  void user; // authenticated but no ownership filter needed — systems are global

  const systems = await queryMany<{
    id: string;
    slug: string;
    name: string;
    category: string;
    thumbnail_color: string;
  }>(
    env.DB,
    `SELECT id, slug, name, category, thumbnail_color FROM design_systems ORDER BY name ASC`,
  );

  return json({ systems });
}

// ── PATCH: assign design system to a project ──────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    return r as Response;
  }

  if (request.method !== 'PATCH') {
    return json({ error: 'Method not allowed' }, { status: 405 });
  }

  const body = await request.json<{ projectId: string; designSystemId: string | null }>();
  const { projectId, designSystemId } = body;

  if (!projectId) return json({ error: 'projectId required' }, { status: 400 });

  // Ensure user owns or is a member of this project
  const project = await queryOne<{ owner_user_id: string }>(
    env.DB,
    `SELECT owner_user_id FROM projects WHERE id = ?`,
    projectId,
  );
  if (!project) return json({ error: 'Project not found' }, { status: 404 });

  const membership = await queryOne<{ role: string }>(
    env.DB,
    `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ?`,
    projectId,
    user.id,
  );
  const isOwner = project.owner_user_id === user.id;
  const role = membership?.role ?? (isOwner ? 'owner' : null);
  if (!role) return json({ error: 'Forbidden' }, { status: 403 });

  // Validate designSystemId if provided
  if (designSystemId) {
    const ds = await queryOne<{ id: string }>(
      env.DB,
      `SELECT id FROM design_systems WHERE id = ?`,
      designSystemId,
    );
    if (!ds) return json({ error: 'Design system not found' }, { status: 404 });
  }

  await execute(
    env.DB,
    `UPDATE projects SET design_system_id = ?, updated_at = datetime('now') WHERE id = ?`,
    designSystemId ?? null,
    projectId,
  );

  return json({ ok: true, designSystemId: designSystemId ?? null });
}
