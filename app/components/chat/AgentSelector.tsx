import { useStore } from '@nanostores/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { selectedAgentId } from '~/lib/stores/chat';
import { currentProjectId } from '~/lib/stores/project';
import { classNames } from '~/utils/classNames';

interface AssignedAgent {
  id: string;
  name: string;
  avatar: string;
  description: string;
}

/**
 * Composer selector for a project-assigned custom agent. When agents are
 * assigned to the current project, this appears next to the Chat-mode picker and
 * lets the user route the builder chat through one of their agents (or back to
 * the default Agent/Plan/Ask flow). Renders nothing when no agents are assigned.
 *
 * Follows the ChatModePicker portal + fixed-position pattern so it is never
 * clipped by the toolbar's overflow.
 */
export function AgentSelector() {
  const projectId = useStore(currentProjectId);
  const activeAgentId = useStore(selectedAgentId);
  const [agents, setAgents] = useState<AssignedAgent[]>([]);
  const [open, setOpen] = useState(false);
  const [dropPos, setDropPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);

  // Load agents assigned to the current project.
  useEffect(() => {
    if (!projectId?.startsWith('p_')) {
      setAgents([]);
      return;
    }

    let cancelled = false;

    fetch(`/api/projects/${projectId}/agents`)
      .then((r) => (r.ok ? r.json<{ agents: AssignedAgent[] }>() : { agents: [] }))
      .then((data) => {
        if (!cancelled) setAgents(data.agents ?? []);
      })
      .catch(() => {
        if (!cancelled) setAgents([]);
      });

    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // If the selected agent is no longer assigned, clear it.
  useEffect(() => {
    if (activeAgentId && agents.length > 0 && !agents.some((a) => a.id === activeAgentId)) {
      selectedAgentId.set(null);
    }
  }, [agents, activeAgentId]);

  useLayoutEffect(() => {
    if (!open || !btnRef.current) {
      setDropPos(null);
      return;
    }

    const rect = btnRef.current.getBoundingClientRect();
    const dropHeight = Math.min(280, window.innerHeight * 0.6);
    const spaceAbove = rect.top;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceAbove > dropHeight || spaceAbove > spaceBelow;
    setDropPos(openUpward ? { top: rect.top - 8, left: rect.left } : { top: rect.bottom + 8, left: rect.left });
  }, [open]);

  useEffect(() => {
    if (!open) return;

    function onDown(e: MouseEvent) {
      if (
        (btnRef.current && btnRef.current.contains(e.target as Node)) ||
        (dropRef.current && dropRef.current.contains(e.target as Node))
      ) {
        return;
      }

      setOpen(false);
    }

    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  if (agents.length === 0) {
    return null;
  }

  const active = agents.find((a) => a.id === activeAgentId) ?? null;
  const isUpward = dropPos ? dropPos.top < (btnRef.current?.getBoundingClientRect().top ?? 0) : true;
  const renderAvatar = (avatar: string, size = 'text-sm') =>
    avatar.startsWith('i-') ? <div className={classNames(avatar, size, 'shrink-0')} /> : <span className={size}>{avatar}</span>;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Use a custom agent for this chat"
        className={classNames(
          'flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
          active
            ? 'text-novaArc-elements-item-contentAccent bg-novaArc-elements-item-backgroundAccent'
            : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
        )}
      >
        {active ? renderAvatar(active.avatar) : <div className="i-ph:robot-bold text-sm shrink-0" />}
        <span>{active ? active.name : 'Agent'}</span>
        <div className="i-ph:caret-down text-[10px] shrink-0 opacity-70" />
      </button>

      {open &&
        dropPos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={dropRef}
            style={{
              position: 'fixed',
              left: dropPos.left,
              ...(isUpward ? { bottom: window.innerHeight - dropPos.top, top: 'auto' } : { top: dropPos.top, bottom: 'auto' }),
              zIndex: 9999,
              width: 280,
            }}
            className="overflow-hidden rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 shadow-xl py-1"
          >
            <button
              type="button"
              onClick={() => {
                selectedAgentId.set(null);
                setOpen(false);
              }}
              className={classNames(
                'flex items-start gap-2.5 w-full px-3 py-2 text-xs text-left transition-colors',
                !active
                  ? 'text-novaArc-elements-item-contentAccent bg-novaArc-elements-item-backgroundAccent'
                  : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
              )}
            >
              <div className="i-ph:lightning-bold text-sm shrink-0 mt-0.5" />
              <div>
                <div className="font-medium">Default modes</div>
                <div className="opacity-70">Use Agent / Plan / Ask.</div>
              </div>
            </button>

            {agents.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => {
                  selectedAgentId.set(a.id);
                  setOpen(false);
                }}
                title={a.description}
                className={classNames(
                  'flex items-start gap-2.5 w-full px-3 py-2 text-xs text-left transition-colors',
                  activeAgentId === a.id
                    ? 'text-novaArc-elements-item-contentAccent bg-novaArc-elements-item-backgroundAccent'
                    : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
                )}
              >
                <div className="mt-0.5">{renderAvatar(a.avatar)}</div>
                <div className="min-w-0">
                  <div className="font-medium truncate">{a.name}</div>
                  {a.description && <div className="opacity-70 truncate">{a.description}</div>}
                </div>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
