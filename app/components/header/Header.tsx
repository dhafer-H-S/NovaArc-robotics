import { useStore } from '@nanostores/react';
import { ClientOnly } from 'remix-utils/client-only';
import { useState } from 'react';
import { chatStore } from '~/lib/stores/chat';
import { saveStatus } from '~/lib/stores/saveStatus';
import { classNames } from '~/utils/classNames';
import { HeaderActionButtons } from './HeaderActionButtons.client';
import { ChatDescription } from '~/lib/persistence/ChatDescription.client';
import { NavDrawer } from '~/components/shell/NavDrawer.client';

function SaveStatusBadge() {
  const status = useStore(saveStatus);

  if (status === 'idle') return null;

  const label =
    status === 'saving' ? 'Saving…' :
    status === 'saved'  ? 'Saved ✓' :
                          '⚠ Save failed';

  const color =
    status === 'saving' ? 'text-novaArc-elements-textSecondary' :
    status === 'saved'  ? 'text-green-400' :
                          'text-red-400';

  return (
    <span className={classNames('text-xs font-medium transition-opacity duration-300', color)}>
      {label}
    </span>
  );
}

export function Header() {
  const chat = useStore(chatStore);
  const [navOpen, setNavOpen] = useState(false);

  return (
    <header
      className={classNames(
        'flex items-center bg-novaArc-elements-background-depth-1 p-5 border-b h-[var(--header-height)]',
        {
          'border-transparent': !chat.started,
          'border-novaArc-elements-borderColor': chat.started,
        },
      )}
    >
      <ClientOnly>{() => <NavDrawer open={navOpen} onClose={() => setNavOpen(false)} />}</ClientOnly>

      {/* Open navigation */}
      <button
        onClick={() => setNavOpen(true)}
        className="flex items-center justify-center w-9 h-9 rounded-lg text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors mr-2 flex-shrink-0"
        title="Open navigation"
        aria-label="Open navigation"
      >
        <div className="i-ph:list-bold w-5 h-5" />
      </button>

      <div className="flex items-center gap-2 z-logo text-novaArc-elements-textPrimary cursor-pointer">
        <a href="/" className="flex items-center gap-2">
          <div className="i-nova-arc:logo w-8 h-8" />
          <span className="text-2xl font-bold italic text-accent">NovaArc</span>
        </a>
      </div>
      <span className="flex-1 px-4 truncate text-center text-novaArc-elements-textPrimary">
        <ClientOnly>{() => <ChatDescription />}</ClientOnly>
      </span>
      {chat.started && (
        <ClientOnly>
          {() => (
            <div className="mr-1 flex items-center gap-3">
              <SaveStatusBadge />
              <HeaderActionButtons />
            </div>
          )}
        </ClientOnly>
      )}
    </header>
  );
}
