/**
 * CollabPresence.tsx
 *
 * Shows avatar dots for other users currently editing the same file.
 * Reads from a Yjs awareness instance.
 */
import { useEffect, useState } from 'react';
import type { Awareness } from 'y-protocols/awareness';
import { classNames } from '~/utils/classNames';

interface PresenceUser {
  clientId: number;
  name: string;
  color: string;
}

interface CollabPresenceProps {
  awareness: Awareness | null;
  selfClientId: number;
}

export function CollabPresence({ awareness, selfClientId }: CollabPresenceProps) {
  const [users, setUsers] = useState<PresenceUser[]>([]);

  useEffect(() => {
    if (!awareness) return;

    const update = () => {
      const states = awareness.getStates();
      const list: PresenceUser[] = [];
      states.forEach((state, clientId) => {
        if (clientId === selfClientId) return;
        const u = state.user as { name?: string; color?: string } | undefined;
        if (u?.name) {
          list.push({ clientId, name: u.name, color: u.color ?? '#7c3aed' });
        }
      });
      setUsers(list);
    };

    awareness.on('change', update);
    update();

    return () => awareness.off('change', update);
  }, [awareness, selfClientId]);

  if (users.length === 0) return null;

  return (
    <div className="flex items-center gap-1 px-2" title={`${users.length} other${users.length === 1 ? '' : 's'} editing`}>
      {users.slice(0, 5).map((u) => (
        <div
          key={u.clientId}
          className="w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold text-white flex-shrink-0 ring-1 ring-novaArc-elements-background-depth-1"
          style={{ backgroundColor: u.color }}
          title={u.name}
        >
          {u.name.charAt(0).toUpperCase()}
        </div>
      ))}
      {users.length > 5 && (
        <span className="text-[10px] text-novaArc-elements-textSecondary">+{users.length - 5}</span>
      )}
    </div>
  );
}
