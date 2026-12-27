/**
 * _app.robotics._index.tsx — Robotics hub (/robotics)
 *
 * Lists the user's robotics builds and links to the intake for a new one.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { listRoboticsProjects } from '~/lib/robotics/service';
import { ROBOTICS_PLATFORM_LABELS, ROBOTICS_PHASE_LABELS, normalizePlatform, normalizePhase } from '~/lib/robotics/types';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  let user;
  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }

  const projects = await listRoboticsProjects(env.DB, user.id);

  return json({
    projects: projects.map((p) => ({
      roboticsId: p.id,
      title: p.title,
      origin: p.origin,
      platform: normalizePlatform(p.target_platform),
      phase: normalizePhase(p.current_phase),
      updatedAt: p.updated_at,
    })),
  });
}

export default function RoboticsHub() {
  const { projects } = useLoaderData<typeof loader>();

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 px-6 py-10">
      <div className="max-w-5xl mx-auto">
        <div className="flex items-start justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-semibold text-novaArc-elements-textPrimary flex items-center gap-2">
              <div className="i-ph:cpu-bold w-6 h-6 text-accent" />
              Robotics sessions
            </h1>
            <p className="text-sm text-novaArc-elements-textSecondary mt-1 max-w-xl">
              Each session is an independent build — start a conversation and NovaArc takes it from idea to
              reality: components, wiring, a real 3D model, and downloadable code. Run several in parallel.
            </p>
          </div>
          <Link
            to="/robotics/new"
            className="flex-shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors"
          >
            <div className="i-ph:plus-bold w-4 h-4" />
            New session
          </Link>
        </div>

        {projects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-novaArc-elements-borderColor p-12 text-center">
            <div className="i-ph:robot-bold w-10 h-10 text-novaArc-elements-textSecondary mx-auto mb-3" />
            <p className="text-novaArc-elements-textPrimary font-medium">No sessions yet</p>
            <p className="text-sm text-novaArc-elements-textSecondary mt-1">
              Start your first build session — even if you don't know the hardware yet.
            </p>
            <Link
              to="/robotics/new"
              className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors"
            >
              <div className="i-ph:plus-bold w-4 h-4" />
              New session
            </Link>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {projects.map((p) => (
              <Link
                key={p.roboticsId}
                to={`/robotics/${p.roboticsId}`}
                className="group rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-4 hover:border-accent/50 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-novaArc-elements-textPrimary font-medium truncate">{p.title}</h2>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-accent/15 text-accent flex-shrink-0">
                    {ROBOTICS_PHASE_LABELS[p.phase]}
                  </span>
                </div>
                <p className="text-xs text-novaArc-elements-textSecondary mt-2 flex items-center gap-1.5">
                  <span>{ROBOTICS_PLATFORM_LABELS[p.platform]}</span>
                  <span className="opacity-40">·</span>
                  <span>{relativeTime(p.updatedAt)}</span>
                </p>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Compact "updated N ago" label from an ISO/SQLite timestamp. */
function relativeTime(value: string): string {
  const then = new Date(value.includes('T') ? value : value.replace(' ', 'T') + 'Z').getTime();
  if (!Number.isFinite(then)) return 'recently';
  const secs = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (secs < 60) return 'just now';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}
