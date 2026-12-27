import { useStore } from '@nanostores/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { buildModeStore } from '~/lib/stores/build-mode';
import { BUILD_MODES, getBuildModeMeta } from '~/lib/build-modes';
import { classNames } from '~/utils/classNames';

/**
 * In-chat build-mode picker. Reads/writes the global `buildModeStore` so the
 * selected mode is attached to every chat request (and persisted to the project by
 * the server). "Auto" clears the mode (legacy infer-from-prompt behavior).
 *
 * The dropdown is portalled to document.body and positioned with `fixed` coords so
 * it is never clipped by the `overflow-hidden` toolbar container.
 */
export function BuildModePicker() {
  const mode = useStore(buildModeStore);
  const [open, setOpen] = useState(false);
  const [dropPos, setDropPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);

  // Compute fixed position from the trigger button's bounding rect.
  useLayoutEffect(() => {
    if (!open || !btnRef.current) { setDropPos(null); return; }
    const rect = btnRef.current.getBoundingClientRect();
    // Prefer opening upward (above the toolbar). The dropdown is max-h-80 (~320px).
    const dropHeight = Math.min(320, window.innerHeight * 0.6);
    const spaceAbove = rect.top;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceAbove > dropHeight || spaceAbove > spaceBelow;
    setDropPos(
      openUpward
        ? { top: rect.top - 8, left: rect.left }   // will translate upward via CSS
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

  const active = getBuildModeMeta(mode);

  // Determine if dropdown should appear above or below based on stored position.
  const isUpward = dropPos ? dropPos.top < (btnRef.current?.getBoundingClientRect().top ?? 0) : true;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Build mode — what kind of project to build"
        className={classNames(
          'flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors',
          active
            ? 'text-novaArc-elements-item-contentAccent bg-novaArc-elements-item-backgroundAccent'
            : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
        )}
      >
        <div className={classNames(active?.icon ?? 'i-ph:magic-wand', 'text-sm shrink-0')} />
        <span>{active ? active.label : 'Auto'}</span>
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
            width: 224,
          }}
          className="max-h-80 overflow-y-auto rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 shadow-xl py-1"
        >
          <button
            type="button"
            onClick={() => { buildModeStore.set('auto'); setOpen(false); }}
            className={classNames(
              'flex items-center gap-2 w-full px-3 py-1.5 text-xs text-left transition-colors',
              mode === 'auto'
                ? 'text-novaArc-elements-item-contentAccent bg-novaArc-elements-item-backgroundAccent'
                : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
            )}
          >
            <div className="i-ph:magic-wand text-sm shrink-0" />
            <span className="font-medium">Auto</span>
            <span className="ml-1 text-novaArc-elements-textTertiary truncate">Infer from prompt</span>
          </button>
          {BUILD_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => { buildModeStore.set(m.id); setOpen(false); }}
              title={m.description}
              className={classNames(
                'flex items-center gap-2 w-full px-3 py-1.5 text-xs text-left transition-colors',
                mode === m.id
                  ? 'text-novaArc-elements-item-contentAccent bg-novaArc-elements-item-backgroundAccent'
                  : 'text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive',
              )}
            >
              <div className={classNames(m.icon, 'text-sm shrink-0')} />
              <span className="font-medium">{m.label}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

