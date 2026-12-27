/**
 * POST /api/robotics/:projectId/companion
 * :projectId is the robotics id (rob_*).
 *
 * Creates a NEW app build (e.g. a mobile app to control the robot) seeded with the
 * robotics project's memory (platform, components, comms interfaces, firmware), and
 * links the two so NovaArc carries the project's context forward. Returns a redirect
 * to the main builder for the new project.
 */
import type { ActionFunctionArgs } from '@remix-run/cloudflare';
import { json } from '@remix-run/cloudflare';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { rateLimit } from '~/lib/middleware/rateLimit';
import { queryOne, execute, newId } from '~/lib/db/client';
import { getPlanLimits } from '~/lib/planLimits';
import { incrementMonthlyUsage } from '~/lib/usage';
import { getRoboticsProject } from '~/lib/robotics/service';
import { buildRoboticsMemory } from '~/lib/robotics/memory.server';
import { normalizeBuildMode } from '~/lib/build-modes';

export async function action({ request, context, params }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);
  const roboticsId = params.projectId ?? '';

  let user;
  try {
    user = await requireAuth(request, env, requestId);
    await rateLimit(env.SESSIONS, 'robotics-companion', user.id, { max: 20, windowSecs: 3600 }, requestId);
  } catch (r) {
    return r as Response;
  }

  const robotics = await getRoboticsProject(env.DB, roboticsId);
  if (!robotics || robotics.user_id !== user.id || robotics.status === 'deleted') {
    return json({ error: 'not_found' }, { status: 404 });
  }

  const body = await request
    .json<{ goal?: string; buildMode?: string }>()
    .catch(() => ({}) as { goal?: string; buildMode?: string });
  const goal = (body.goal ?? '').trim() || `A mobile app to monitor and control "${robotics.title}".`;
  const buildMode = normalizeBuildMode(body.buildMode ?? 'mobile');

  // Plan cap.
  const planLimits = getPlanLimits(user.planTier);
  if (planLimits.projects !== null) {
    const countRow = await queryOne<{ n: number }>(
      env.DB,
      `SELECT COUNT(*) as n FROM projects WHERE owner_user_id = ? AND status != 'deleted'`,
      user.id,
    );
    if ((countRow?.n ?? 0) >= planLimits.projects) {
      return json(
        { error: `Your ${user.planTier} plan allows up to ${planLimits.projects} projects.` },
        { status: 402 },
      );
    }
  }

  const workspace = await queryOne<{ id: string }>(
    env.DB,
    `SELECT w.id FROM user_active_workspace uaw JOIN workspaces w ON w.id = uaw.workspace_id WHERE uaw.user_id = ?`,
    user.id,
  );
  if (!workspace) return json({ error: 'no_workspace' }, { status: 404 });

  // Build the source project's memory and bake it into the seed prompt.
  const memory = await buildRoboticsMemory(env, roboticsId).catch(() => null);
  const seedPrompt =
    `${goal}\n\n` +
    `This build extends an existing NovaArc project. Use its details so the two work together ` +
    `(match its communication interfaces and control model):\n` +
    `${memory?.summary ?? robotics.title}`;

  const projectId = newId('p');
  const projectName = goal.length > 60 ? `${goal.slice(0, 57)}…` : goal;
  const buildModeValue = buildMode === 'auto' ? null : buildMode;

  await execute(
    env.DB,
    `INSERT INTO projects
       (id, workspace_id, owner_user_id, title, seed_prompt, build_mode, visibility, db_provider, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'private', 'inherit', 'active', datetime('now'), datetime('now'))`,
    projectId, workspace.id, user.id, projectName, seedPrompt, buildModeValue,
  );
  await execute(
    env.DB,
    `INSERT INTO project_memberships (project_id, user_id, role, invite_status, created_at, updated_at)
     VALUES (?, ?, 'owner', 'accepted', datetime('now'), datetime('now'))`,
    projectId, user.id,
  );
  await execute(
    env.DB,
    `INSERT INTO project_interactions (project_id, user_id, last_viewed_at, created_at, updated_at)
     VALUES (?, ?, datetime('now'), datetime('now'), datetime('now'))
     ON CONFLICT(project_id, user_id) DO UPDATE SET last_viewed_at = datetime('now')`,
    projectId, user.id,
  );
  // Link the new build back to the robotics project it builds on.
  await execute(
    env.DB,
    `INSERT INTO project_links (id, child_project_id, parent_project_id, relation, created_at)
     VALUES (?, ?, ?, 'companion', datetime('now'))`,
    newId('plink'), projectId, robotics.project_id,
  ).catch(() => undefined);

  await incrementMonthlyUsage(env.DB, user.id, { projectsCreated: 1 }).catch(() => undefined);

  return json({ ok: true, projectId, redirectTo: `/chat/${projectId}` }, { status: 201 });
}
