/**
 * _app.agents._index.tsx — Agents hub (/agents)
 *
 * Lists the user's custom agents and links to the creation wizard.
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Link, useLoaderData } from '@remix-run/react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { listAgents } from '~/lib/agents/service';
import { getSkillMeta } from '~/lib/agents/skills-catalog';

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;

  let user;
  try {
    user = await requireAuth(request, env, context.requestId ?? nanoid(12));
  } catch {
    throw redirect('/login');
  }

  const agents = await listAgents(env, user.id);

  return json({
    agents: agents.map((a) => ({
      id: a.id,
      name: a.name,
      avatar: a.avatar,
      description: a.description,
      skillIds: a.skills.map((s) => s.id),
      requiresBrowser: a.requiresBrowser,
      updatedAt: a.updatedAt,
    })),
  });
}

/** Render an emoji avatar or a Phosphor icon class. */
function AgentAvatar({ avatar, className = '' }: { avatar: string; className?: string }) {
  if (avatar.startsWith('i-ph:') || avatar.startsWith('i-')) {
    return <div className={`${avatar} ${className}`} />;
  }

  return <span className={className}>{avatar}</span>;
}

export default function AgentsHub() {
  const { agents } = useLoaderData<typeof loader>();

  return (
    <div className="min-h-screen bg-novaArc-elements-background-depth-1 px-6 py-10">
      <div className="max-w-5xl mx-auto">
        <div className="flex items-start justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-semibold text-novaArc-elements-textPrimary flex items-center gap-2">
              <div className="i-ph:robot-bold w-6 h-6 text-accent" />
              Agents
            </h1>
            <p className="text-sm text-novaArc-elements-textSecondary mt-1 max-w-xl">
              Create custom AI agents, give them skills, and put them to work — chat with them, assign them to a
              project, or let them act for you in a live browser.
            </p>
          </div>
          <Link
            to="/agents/new"
            className="flex-shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors"
          >
            <div className="i-ph:plus-bold w-4 h-4" />
            New agent
          </Link>
        </div>

        {agents.length === 0 ? (
          <div className="rounded-xl border border-dashed border-novaArc-elements-borderColor px-6 py-16 text-center">
            <div className="i-ph:robot-bold w-10 h-10 mx-auto text-novaArc-elements-textTertiary mb-3" />
            <h2 className="text-lg font-medium text-novaArc-elements-textPrimary">No agents yet</h2>
            <p className="text-sm text-novaArc-elements-textSecondary mt-1 max-w-md mx-auto">
              Build your first agent — for example a research assistant, a content writer, or a browser agent that
              posts to LinkedIn or designs in Canva.
            </p>
            <Link
              to="/agents/new"
              className="mt-5 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-accent text-white text-sm font-medium hover:bg-accent/90 transition-colors"
            >
              <div className="i-ph:plus-bold w-4 h-4" />
              Create an agent
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {agents.map((a) => (
              <Link
                key={a.id}
                to={`/agents/${a.id}`}
                className="group rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-5 hover:border-accent/50 transition-colors"
              >
                <div className="flex items-center gap-3 mb-3">
                  <div className="flex-shrink-0 w-10 h-10 rounded-lg bg-novaArc-elements-background-depth-3 flex items-center justify-center text-accent text-lg">
                    <AgentAvatar avatar={a.avatar} className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-medium text-novaArc-elements-textPrimary truncate">{a.name}</div>
                    {a.requiresBrowser && (
                      <div className="text-xs text-accent flex items-center gap-1">
                        <div className="i-ph:globe-bold w-3 h-3" />
                        Browser agent
                      </div>
                    )}
                  </div>
                </div>
                <p className="text-sm text-novaArc-elements-textSecondary line-clamp-2 min-h-[2.5rem]">
                  {a.description || 'No description yet.'}
                </p>
                {a.skillIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-3">
                    {a.skillIds.slice(0, 4).map((id) => {
                      const meta = getSkillMeta(id);
                      if (!meta) return null;

                      return (
                        <span
                          key={id}
                          className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary"
                        >
                          <div className={`${meta.icon} w-3 h-3`} />
                          {meta.label}
                        </span>
                      );
                    })}
                    {a.skillIds.length > 4 && (
                      <span className="text-xs px-2 py-0.5 text-novaArc-elements-textTertiary">
                        +{a.skillIds.length - 4}
                      </span>
                    )}
                  </div>
                )}
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
