/**
 * ProjectCard.tsx — Reusable project card for grid layouts.
 *
 * Used by: _app.projects._index, _app.projects.starred, home dashboard
 * Shows: preview image/fallback, name, owner, last edited, star toggle, optional role badge
 */
import { memo } from 'react';
import { Form, Link } from '@remix-run/react';
import { classNames } from '~/utils/classNames';

export interface ProjectCardData {
  id: string;
  name: string;
  ownerName: string;
  lastEditedAt: string;
  previewImageUrl: string | null;
  isStarred: boolean;
  role?: string;
  visibility?: string;
}

interface ProjectCardProps {
  project: ProjectCardData;
  /** If true renders the star as filled yellow; form posts unstar intent */
  onStarToggle?: boolean;
  /** Show role badge (viewer/editor/co_owner) */
  showRole?: boolean;
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const ROLE_COLORS: Record<string, string> = {
  owner:    'bg-accent/10 text-accent',
  co_owner: 'bg-purple-500/10 text-purple-400',
  editor:   'bg-purple-500/10 text-purple-400',
  viewer:   'bg-novaArc-elements-background-depth-3 text-novaArc-elements-textSecondary',
};

export const ProjectCard = memo(function ProjectCard({ project, showRole = false }: ProjectCardProps) {
  return (
    <div className="group relative flex flex-col rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 overflow-hidden hover:border-accent/40 transition-colors">
      {/* Preview thumbnail */}
      <Link to={`/projects/${project.id}`} className="block h-36 bg-novaArc-elements-background-depth-3 overflow-hidden flex-shrink-0">
        {project.previewImageUrl ? (
          <img
            src={project.previewImageUrl}
            alt={project.name}
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <div className="i-ph:app-window-bold w-10 h-10 text-novaArc-elements-textSecondary opacity-30" />
          </div>
        )}
      </Link>

      {/* Footer row */}
      <div className="flex items-start gap-2 px-3 py-2.5">
        <div className="flex-1 min-w-0">
          <Link
            to={`/projects/${project.id}`}
            className="text-sm font-medium text-novaArc-elements-textPrimary truncate block hover:text-accent transition-colors"
          >
            {project.name}
          </Link>
          <p className="text-xs text-novaArc-elements-textSecondary mt-0.5 truncate">
            {project.ownerName} · {timeAgo(project.lastEditedAt)}
          </p>
        </div>

        {/* Role badge */}
        {showRole && project.role && (
          <span className={classNames(
            'text-[10px] font-medium px-1.5 py-0.5 rounded-full capitalize flex-shrink-0 mt-0.5',
            ROLE_COLORS[project.role] ?? ROLE_COLORS.viewer,
          )}>
            {project.role.replace('_', ' ')}
          </span>
        )}

        {/* Star toggle */}
        <Form method="post" className="flex-shrink-0">
          <input type="hidden" name="projectId" value={project.id} />
          <input type="hidden" name="intent" value={project.isStarred ? 'unstar' : 'star'} />
          <button
            type="submit"
            aria-label={project.isStarred ? 'Unstar project' : 'Star project'}
            className={classNames(
              'w-7 h-7 flex items-center justify-center rounded-md hover:bg-novaArc-elements-item-backgroundActive transition-colors',
              project.isStarred
                ? 'text-yellow-400'
                : 'text-novaArc-elements-textSecondary opacity-0 group-hover:opacity-100',
            )}
          >
            <div className={classNames('w-4 h-4', project.isStarred ? 'i-ph:star-fill' : 'i-ph:star-bold')} />
          </button>
        </Form>
      </div>

      {/* Visibility chip (private/link) */}
      {project.visibility && project.visibility !== 'private' && (
        <div className="absolute top-2 left-2">
          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-black/50 text-white capitalize">
            {project.visibility}
          </span>
        </div>
      )}
    </div>
  );
});
