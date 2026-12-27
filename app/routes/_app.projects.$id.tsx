/**
 * _app.projects.$id.tsx — Layout for /projects/:id/*
 *
 * Thin layout: back link + project name heading + Overview / Collaborators tab nav + Outlet.
 * All data and actions live in child routes (_index, collaborators).
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, NavLink, Outlet, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';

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
    queryOne<{ id: string; name: string; owner_id: string }>(
      env.DB,
      `SELECT p.id, p.title as name, p.owner_user_id as owner_id
       FROM projects p WHERE p.id = ?`,
      projectId,
    ),
    queryOne<{ role: string }>(
      env.DB,
      `SELECT role FROM project_memberships WHERE project_id = ? AND user_id = ?`,
      projectId, user.id,
    ),
  ]);

  if (!project) throw new Response('Project not found', { status: 404 });

  const isOwner = project.owner_id === user.id;
  const role = membership?.role ?? (isOwner ? 'owner' : null);
  if (!role) throw new Response('Forbidden', { status: 403 });

  return json({ project: { id: project.id, name: project.name }, role, isOwner });
}

// ── Layout ────────────────────────────────────────────────────────────────────

const TAB_LINK = 'px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap';

export default function ProjectLayout() {
  const { project } = useLoaderData<typeof loader>();

  return (
    <div className="flex flex-col h-full">
      {/* Back + project name header */}
      <div className="flex-shrink-0 flex items-center gap-3 px-6 py-4 border-b border-novaArc-elements-borderColor">
        <Link
          to="/projects"
          className="text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
          aria-label="Back to projects"
        >
          <div className="i-ph:arrow-left-bold w-4 h-4" />
        </Link>
        <h1 className="text-base font-semibold text-novaArc-elements-textPrimary truncate">{project.name}</h1>
      </div>

      {/* Tab navigation */}
      <div className="flex-shrink-0 border-b border-novaArc-elements-borderColor px-6">
        <nav className="flex gap-1 -mb-px" aria-label="Project tabs">
          <NavLink
            to={`/projects/${project.id}`}
            end
            className={({ isActive }) =>
              classNames(
                TAB_LINK,
                isActive
                  ? 'border-accent text-novaArc-elements-textPrimary'
                  : 'border-transparent text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:border-novaArc-elements-borderColor',
              )
            }
          >
            Overview
          </NavLink>
          <NavLink
            to={`/projects/${project.id}/collaborators`}
            className={({ isActive }) =>
              classNames(
                TAB_LINK,
                isActive
                  ? 'border-accent text-novaArc-elements-textPrimary'
                  : 'border-transparent text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:border-novaArc-elements-borderColor',
              )
            }
          >
            Collaborators
          </NavLink>
          <NavLink
            to={`/projects/${project.id}/env`}
            className={({ isActive }) =>
              classNames(
                TAB_LINK,
                isActive
                  ? 'border-accent text-novaArc-elements-textPrimary'
                  : 'border-transparent text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:border-novaArc-elements-borderColor',
              )
            }
          >
            Env Vars
          </NavLink>
          <NavLink
            to={`/projects/${project.id}/checkpoints`}
            className={({ isActive }) =>
              classNames(
                TAB_LINK,
                isActive
                  ? 'border-accent text-novaArc-elements-textPrimary'
                  : 'border-transparent text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:border-novaArc-elements-borderColor',
              )
            }
          >
            Checkpoints
          </NavLink>
          <NavLink
            to={`/projects/${project.id}/github`}
            className={({ isActive }) =>
              classNames(
                TAB_LINK,
                isActive
                  ? 'border-accent text-novaArc-elements-textPrimary'
                  : 'border-transparent text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:border-novaArc-elements-borderColor',
              )
            }
          >
            GitHub
          </NavLink>
          <NavLink
            to={`/projects/${project.id}/design`}
            className={({ isActive }) =>
              classNames(
                TAB_LINK,
                isActive
                  ? 'border-accent text-novaArc-elements-textPrimary'
                  : 'border-transparent text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:border-novaArc-elements-borderColor',
              )
            }
          >
            Design System
          </NavLink>
        </nav>
      </div>

      {/* Child route content */}
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-5xl mx-auto px-6 py-8">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
