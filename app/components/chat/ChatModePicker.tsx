import { useStore } from '@nanostores/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { chatMode } from '~/lib/stores/chat';
import { CHAT_MODES, getChatModeMeta, type ChatMode } from '~/lib/chat-modes';
import { classNames } from '~/utils/classNames';

/**
 * Mode picker (Agent / Plan / Ask). Governs HOW the assistant responds — build now
 * (agent), interview-then-build (plan), or discuss only (ask).
 *
 * Two usages:
 *  - In-chat (default): reads/writes the global `chatMode` store so the mode is
 *    attached to every chat request.
 *  - Controlled (home composer): pass `value` + `onChange` to drive local form state.
 *
 * The dropdown is portalled to document.body and positioned with `fixed` coords so
 * it is never clipped by the `overflow-hidden` toolbar container.
 */
interface ChatModePickerProps {
  value?: ChatMode;
  onChange?: (mode: ChatMode) => void;
}

export function ChatModePicker({ value, onChange }: ChatModePickerProps = {}) {
  const atomMode = useStore(chatMode);
  const mode = value ?? atomMode;
  const setMode = (m: ChatMode) => {
    if (onChange) onChange(m);
    else chatMode.set(m);
  };
  const [open, setOpen] = useState(false);
  const [dropPos, setDropPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);

  // Compute fixed position from the trigger button's bounding rect.
  useLayoutEffect(() => {
    if (!open || !btnRef.current) { setDropPos(null); return; }
    const rect = btnRef.current.getBoundingClientRect();
    const dropHeight = Math.min(240, window.innerHeight * 0.6);
    const spaceAbove = rect.top;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceAbove > dropHeight || spaceAbove > spaceBelow;
    setDropPos(
      openUpward
        ? { top: rect.top - 8, left: rect.left }
        : { top: rect.bottom + 8, left: rect.left },
    );
  }, [open]);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (
        btnRef.current && btnRef.current.contains(e.target as Node) ||
        dropRef.current && dropRef.current.contains(e.target as Node)
      ) return;
      setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  // Close on Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const active = getChatModeMeta(mode);

  const isUpward = dropPos ? dropPos.top < (btnRef.current?.getBoundingClientRect().top ?? 0) : true;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Chat mode — how the assistant responds"
        className={classNames(
          'flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
          'text-novaArc-elements-item-contentAccent bg-novaArc-elements-item-backgroundAccent',
        )}
      >
        <div className={classNames(active?.icon ?? 'i-ph:lightning-bold', 'text-sm shrink-0')} />
        <span>{active?.label ?? 'Agent'}</span>
        <div className="i-ph:caret-down text-[10px] shrink-0 opacity-70" />
      </button>

      {open && dropPos && typeof document !== 'undefined' && createPortal(
        <div
          ref={dropRef}
          style={{
            position: 'fixed',
            left: dropPos.left,
            ...(isUpward
              ? { bottom: window.innerHeight - dropPos.top, top: 'auto' }
              : { top: dropPos.top, bottom: 'auto' }),
            zIndex: 9999,
            width: 260,
          }}
          className="overflow-hidden rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 shadow-xl py-1"
        >
          {CHAT_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => { setMode(m.id); setOpen(false); }}
              title={m.description}
              className={classNames(
                'flex items-start gap-2.5 w-full px-3 py-2 text-xs text-left transition-colors',
                mode === m.id
                  ? 'text-novaArc-elements-item-contentAccent bg-novaArc-elements-item-backgroundAccent'
                  : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
              )}
            >
              <div className={classNames(m.icon, 'text-sm shrink-0 mt-0.5')} />
              <div className="flex-1 min-w-0">
                <div className="font-medium">{m.label}</div>
                <div className="text-novaArc-elements-textTertiary mt-0.5">{m.description}</div>
              </div>
              {mode === m.id && <div className="i-ph:check-bold text-sm shrink-0 mt-0.5" />}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
