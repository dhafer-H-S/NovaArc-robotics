/**
 * _app.projects.$id.design.tsx — Design System picker for a project
 *
 * Route: /projects/:id/design
 * Shows a grid of 20 curated design systems. Clicking one sets it as the
 * active design system for this project (injected into every chat message).
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useActionData, useLoaderData, useNavigation } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryMany, queryOne, execute } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';

// ── Types ─────────────────────────────────────────────────────────────────────

interface DesignSystem {
  id: string;
  slug: string;
  name: string;
  category: string;
  thumbnail_color: string;
}

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context, params }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const projectId = params.id;
  if (!projectId) throw redirect('/projects');

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const [project, membership] = await Promise.all([
    queryOne<{ id: string; owner_user_id: string; design_system_id: string | null }>(
      env.DB,
      `SELECT id, owner_user_id, design_system_id FROM projects WHERE id = ?`,
      projectId,
    ),
    queryOne<{ role: string }>(
      env.DB,
      `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ?`,
      projectId,
      user.id,
    ),
  ]);

  if (!project) throw new Response('Project not found', { status: 404 });

  const isOwner = project.owner_user_id === user.id;
  const role = membership?.role ?? (isOwner ? 'owner' : null);
  if (!role) throw new Response('Forbidden', { status: 403 });

  const systems = await queryMany<DesignSystem>(
    env.DB,
    `SELECT id, slug, name, category, thumbnail_color FROM design_systems ORDER BY name ASC`,
  );

  return json({
    projectId,
    activeDesignSystemId: project.design_system_id,
    systems,
    canEdit: isOwner || role === 'editor' || role === 'admin',
  });
}

// ── Action ────────────────────────────────────────────────────────────────────

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const projectId = params.id;
  if (!projectId) return json({ error: 'Missing project ID' }, { status: 400 });

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch (r) {
    throw r;
  }

  const project = await queryOne<{ owner_user_id: string }>(
    env.DB,
    `SELECT owner_user_id FROM projects WHERE id = ?`,
    projectId,
  );
  if (!project) return json({ error: 'Not found' }, { status: 404 });

  const membership = await queryOne<{ role: string }>(
    env.DB,
    `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ?`,
    projectId,
    user.id,
  );
  const isOwner = project.owner_user_id === user.id;
  const role = membership?.role ?? (isOwner ? 'owner' : null);
  if (!role) return json({ error: 'Forbidden' }, { status: 403 });

  const form = await request.formData();
  const designSystemId = form.get('designSystemId') as string | null;

  // Validate
  if (designSystemId && designSystemId !== '__clear__') {
    const ds = await queryOne<{ id: string }>(
      env.DB,
      `SELECT id FROM design_systems WHERE id = ?`,
      designSystemId,
    );
    if (!ds) return json({ error: 'Invalid design system' }, { status: 400 });
  }

  await execute(
    env.DB,
    `UPDATE projects SET design_system_id = ?, updated_at = datetime('now') WHERE id = ?`,
    designSystemId === '__clear__' ? null : (designSystemId ?? null),
    projectId,
  );

  return json({ ok: true, activeDesignSystemId: designSystemId === '__clear__' ? null : designSystemId });
}

// ── UI ────────────────────────────────────────────────────────────────────────

const CATEGORY_LABELS: Record<string, string> = {
  brand: 'Brand Systems',
  minimal: 'Minimal',
  material: 'Platform',
  custom: 'Custom',
};

export default function ProjectDesignPage() {
  const { systems, activeDesignSystemId, canEdit } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const saving = navigation.state === 'submitting';

  // Derive current active after optimistic update
  const currentActiveId = actionData && 'activeDesignSystemId' in actionData
    ? actionData.activeDesignSystemId
    : activeDesignSystemId;

  // Group by category
  const grouped = systems.reduce<Record<string, DesignSystem[]>>((acc, ds) => {
    const cat = ds.category ?? 'brand';
    if (!acc[cat]) acc[cat] = [];
    acc[cat].push(ds);
    return acc;
  }, {});

  const activeSystem = systems.find((s) => s.id === currentActiveId);

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h2 className="text-xl font-semibold text-novaArc-elements-textPrimary">Design System</h2>
        <p className="mt-1 text-sm text-novaArc-elements-textSecondary">
          Choose a design system for this project. When set, every AI generation will follow
          its exact color tokens, typography rules, and component patterns.
        </p>
      </div>

      {/* Active system banner */}
      {currentActiveId && activeSystem && (
        <div
          className="flex items-center justify-between gap-4 rounded-lg border border-novaArc-elements-borderColor px-5 py-4"
          style={{ borderColor: `${activeSystem.thumbnail_color}40` }}
        >
          <div className="flex items-center gap-3">
            <div
              className="w-8 h-8 rounded-md flex-shrink-0"
              style={{ background: activeSystem.thumbnail_color }}
            />
            <div>
              <p className="text-sm font-medium text-novaArc-elements-textPrimary">
                Active: <span style={{ color: activeSystem.thumbnail_color }}>{activeSystem.name}</span>
              </p>
              <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">
                This design system is injected into every chat message in this project.
              </p>
            </div>
          </div>
          {canEdit && (
            <Form method="post">
              <input type="hidden" name="designSystemId" value="__clear__" />
              <button
                type="submit"
                disabled={saving}
                className="text-xs text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors px-3 py-1.5 border border-novaArc-elements-borderColor rounded-md hover:border-novaArc-elements-borderColor/60"
              >
                Remove
              </button>
            </Form>
          )}
        </div>
      )}

      {/* Error */}
      {actionData && 'error' in actionData && (
        <p className="text-sm text-red-400">{actionData.error}</p>
      )}

      {/* Systems grid */}
      {Object.entries(grouped).map(([category, categorySystems]) => (
        <div key={category}>
          <h3 className="text-xs font-semibold text-novaArc-elements-textSecondary uppercase tracking-widest mb-4">
            {CATEGORY_LABELS[category] ?? category}
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {categorySystems.map((ds) => {
              const isActive = ds.id === currentActiveId;
              return (
                <Form method="post" key={ds.id}>
                  <input
                    type="hidden"
                    name="designSystemId"
                    value={isActive ? '__clear__' : ds.id}
                  />
                  <button
                    type="submit"
                    disabled={!canEdit || saving}
                    className={classNames(
                      'w-full text-left rounded-lg border p-4 transition-all group',
                      'hover:border-novaArc-elements-borderColor/60',
                      isActive
                        ? 'border-accent/60 bg-accent/5'
                        : 'border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 hover:bg-novaArc-elements-background-depth-3',
                      !canEdit && 'cursor-default opacity-70',
                    )}
                  >
                    {/* Color swatch */}
                    <div
                      className="w-full h-10 rounded-md mb-3"
                      style={{ background: ds.thumbnail_color }}
                    />
                    {/* Name + active check */}
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-sm font-medium text-novaArc-elements-textPrimary truncate">
                        {ds.name}
                      </span>
                      {isActive && (
                        <span className="flex-shrink-0 w-4 h-4 rounded-full bg-accent flex items-center justify-center">
                          <span className="i-ph:check-bold w-2.5 h-2.5 text-white" />
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-novaArc-elements-textSecondary mt-0.5 block">
                      {ds.category === 'minimal' ? 'Minimal' : ds.category === 'material' ? 'Platform' : 'Brand'}
                    </span>
                  </button>
                </Form>
              );
            })}
          </div>
        </div>
      ))}

      {systems.length === 0 && (
        <div className="text-center py-16 text-novaArc-elements-textSecondary text-sm">
          No design systems available yet.
        </div>
      )}
    </div>
  );
}
