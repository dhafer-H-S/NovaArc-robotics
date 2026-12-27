/**
 * _app.projects.new.tsx — New project page with the build-mode picker
 *
 * GET  /projects/new  — shows the 11 build modes (Auto + the 10 BUILD_MODES)
 * POST /projects/new  — creates a project with the chosen build mode
 *   Body: { buildMode?: string }
 */
import { redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useNavigation, useSearchParams } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { useState } from 'react';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne, execute, newId } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';
import { getPlanLimits } from '~/lib/planLimits';
import { incrementMonthlyUsage } from '~/lib/usage';
import { BUILD_MODES, getBuildModeMeta, normalizeBuildMode, type BuildMode } from '~/lib/build-modes';

// ── Build-mode cards (Auto + the 10 build modes) ───────────────────────────────

interface ModeCard {
  id: BuildMode;
  label: string;
  icon: string;
  description: string;
}

const MODE_CARDS: ModeCard[] = [
  {
    id: 'auto',
    label: 'Auto',
    icon: 'i-ph:magic-wand-bold',
    description: 'Let NovaArc decide what to build from your prompt.',
  },
  ...BUILD_MODES.map((m) => ({ id: m.id, label: m.label, icon: m.icon, description: m.description })),
];

// ── Loader — just verify auth ─────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  try {
    await requireAuth(request, env, nanoid(12));
  } catch {
    throw redirect('/login');
  }
  return null;
}

// ── Action — create project ───────────────────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const workspace = await queryOne<{ id: string }>(
    env.DB,
    `SELECT w.id FROM user_active_workspace uaw JOIN workspaces w ON w.id = uaw.workspace_id WHERE uaw.user_id = ?`,
    user.id,
  );

  if (!workspace) throw redirect('/projects?error=no_workspace');

  // ── Plan: project count cap ────────────────────────────────────────────────
  const planLimits = getPlanLimits(user.planTier);
  if (planLimits.projects !== null) {
    const countRow = await queryOne<{ n: number }>(
      env.DB,
      `SELECT COUNT(*) as n FROM projects WHERE owner_user_id = ? AND status != 'deleted'`,
      user.id,
    );
    if ((countRow?.n ?? 0) >= planLimits.projects) {
      throw redirect(`/projects/new?error=project_limit&max=${planLimits.projects}`);
    }
  }

  const formData = await request.formData();
  const buildMode = normalizeBuildMode(formData.get('buildMode') as string | null);
  const buildModeValue = buildMode === 'auto' ? null : buildMode;
  const modeMeta = getBuildModeMeta(buildMode);
  const title = modeMeta ? `New ${modeMeta.label}` : 'Untitled project';

  const projectId = newId('p');

  await execute(
    env.DB,
    `INSERT INTO projects
       (id, workspace_id, owner_user_id, title, seed_prompt, build_mode, visibility, db_provider, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?, 'private', 'inherit', 'active', datetime('now'), datetime('now'))`,
    projectId, workspace.id, user.id, title, buildModeValue,
  );

  await execute(
    env.DB,
    `INSERT INTO project_memberships (project_id, user_id, role, invite_status, created_at, updated_at)
     VALUES (?, ?, 'owner', 'accepted', datetime('now'), datetime('now'))`,
    projectId, user.id,
  );

  // Record interaction so it appears in recently-viewed on home dashboard
  await execute(
    env.DB,
    `INSERT INTO project_interactions (project_id, user_id, last_viewed_at, created_at, updated_at)
     VALUES (?, ?, datetime('now'), datetime('now'), datetime('now'))
     ON CONFLICT(project_id, user_id) DO UPDATE SET last_viewed_at = datetime('now')`,
    projectId, user.id,
  );

  // Inject built-in backend env vars so AI can use VITE_DATA_API_BASE without Supabase
  await execute(env.DB, `INSERT INTO project_env_vars (id, project_id, key, value, created_at, updated_at) VALUES (?, ?, ?, ?, datetime('now'), datetime('now')) ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`, newId('ev'), projectId, 'VITE_PROJECT_ID', projectId);
  await execute(env.DB, `INSERT INTO project_env_vars (id, project_id, key, value, created_at, updated_at) VALUES (?, ?, ?, ?, datetime('now'), datetime('now')) ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`, newId('ev'), projectId, 'VITE_DATA_API_BASE', `https://novaarc.dev/api/projects/${projectId}/data`);

  await incrementMonthlyUsage(env.DB, user.id, { projectsCreated: 1 });

  throw redirect(`/chat/${projectId}`);
}

// ── UI ────────────────────────────────────────────────────────────────────────

export default function NewProject() {
  const navigation = useNavigation();
  const [searchParams] = useSearchParams();
  const [selected, setSelected] = useState<BuildMode>('auto');
  const isSubmitting = navigation.state === 'submitting';
  const limitError = searchParams.get('error') === 'project_limit';
  const limitMax = searchParams.get('max');

  const selectedMeta = getBuildModeMeta(selected);

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 px-4 py-12">
      <div className="max-w-4xl mx-auto">
        {/* Plan limit error */}
        {limitError && (
          <div className="mb-6 rounded-xl border border-orange-500/30 bg-orange-500/10 px-4 py-3 text-sm text-orange-400">
            Your plan allows up to <strong>{limitMax}</strong> projects.{' '}
            <a href="/settings/billing" className="underline hover:text-orange-300">
              Upgrade to Pro
            </a>{' '}
            for unlimited projects.
          </div>
        )}

        {/* Header */}
        <div className="text-center mb-10">
          <h1 className="text-3xl font-bold text-novaArc-elements-textPrimary mb-2">Start a new project</h1>
          <p className="text-novaArc-elements-textSecondary text-sm">
            Pick what you want to build. NovaArc will set it up for you.
          </p>
        </div>

        {/* Build-mode grid — all 11 options */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 mb-8">
          {MODE_CARDS.map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={() => setSelected(card.id)}
              className={classNames(
                'flex flex-col items-start gap-2 p-4 rounded-xl border-2 transition-all text-left relative overflow-hidden',
                selected === card.id
                  ? 'border-novaArc-elements-item-contentAccent bg-novaArc-elements-item-backgroundAccent/10'
                  : 'border-novaArc-elements-borderColor hover:border-novaArc-elements-item-contentAccent/50 hover:bg-novaArc-elements-item-backgroundActive',
              )}
            >
              <div
                className={classNames(
                  card.icon,
                  'text-2xl',
                  selected === card.id ? 'text-novaArc-elements-item-contentAccent' : 'text-novaArc-elements-textSecondary',
                )}
              />
              <div>
                <p className="text-sm font-semibold text-novaArc-elements-textPrimary">{card.label}</p>
                <p className="text-xs text-novaArc-elements-textSecondary mt-0.5 leading-relaxed">{card.description}</p>
              </div>
              {selected === card.id && (
                <div className="absolute top-2 right-2 i-ph:check-circle-fill text-novaArc-elements-item-contentAccent text-base" />
              )}
            </button>
          ))}
        </div>

        {/* CTA */}
        <Form method="post" className="flex justify-center">
          <input type="hidden" name="buildMode" value={selected} />
          <button
            type="submit"
            disabled={isSubmitting}
            className="px-8 py-3 rounded-xl bg-novaArc-elements-button-primary-background text-novaArc-elements-button-primary-text text-sm font-semibold hover:opacity-90 disabled:opacity-50 transition-opacity flex items-center gap-2"
          >
            {isSubmitting ? (
              <>
                <div className="i-svg-spinners:90-ring-with-bg text-base" />
                Creating…
              </>
            ) : (
              <>
                <div className="i-ph:rocket-launch text-base" />
                {selectedMeta ? `Start a ${selectedMeta.label} project` : 'Start a new project'}
              </>
            )}
          </button>
        </Form>
      </div>
    </div>
  );
}

