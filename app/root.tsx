import type { LinksFunction, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Links, Meta, Outlet, Scripts, ScrollRestoration, useLoaderData, useMatches } from '@remix-run/react';
import { useState } from 'react';
import { getAuthUser } from '~/lib/middleware/auth';
import type { SessionUser } from 'load-context';
import { SessionContext } from '~/lib/session-context';
import { ImpersonationBanner } from '~/components/shell/ImpersonationBanner';
import tailwindReset from '@unocss/reset/tailwind-compat.css?url';
import { themeStore } from './lib/stores/theme';
import { languageStore } from './lib/stores/language';
import { stripIndents } from './utils/stripIndent';
import { createHead } from 'remix-island';
import { useEffect } from 'react';
import reactToastifyStyles from 'react-toastify/dist/ReactToastify.css?url';
import globalStyles from './styles/index.scss?url';
import xtermStyles from '@xterm/xterm/css/xterm.css?url';

import 'virtual:uno.css';

export const links: LinksFunction = () => [
  {
    rel: 'icon',
    href: '/favicon.svg',
    type: 'image/svg+xml',
  },
  { rel: 'stylesheet', href: reactToastifyStyles },
  { rel: 'stylesheet', href: tailwindReset },
  { rel: 'stylesheet', href: globalStyles },
  { rel: 'stylesheet', href: xtermStyles },
  {
    rel: 'preconnect',
    href: 'https://fonts.googleapis.com',
  },
  {
    rel: 'preconnect',
    href: 'https://fonts.gstatic.com',
    crossOrigin: 'anonymous',
  },
  {
    rel: 'stylesheet',
    href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap',
  },
  {
    // Monospace face for the Robotics build workspace's terminal aesthetic.
    rel: 'stylesheet',
    href: 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&display=swap',
  },
];

const inlineThemeCode = stripIndents`
  setTutorialKitTheme();

  function setTutorialKitTheme() {
    let theme = localStorage.getItem('nova_arc_theme');

    if (!theme) {
      theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }

    document.querySelector('html')?.setAttribute('data-theme', theme);
  }
`;

export const Head = createHead(() => (
  <>
    <meta charSet="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <Meta />
    <Links />
    <script dangerouslySetInnerHTML={{ __html: inlineThemeCode }} />
  </>
));

// ── Session context ──────────────────────────────────────────────────────────

// Defined in ~/lib/session-context to avoid a root ↔ ImpersonationBanner import
// cycle; re-exported here to preserve the existing import surface.
export { SessionContext, useSessionUser } from '~/lib/session-context';

// ── Root loader: bootstrap session ──────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? 'root';
  const user = await getAuthUser(request, env, requestId);
  return { user };
}

// ── Layout + App ─────────────────────────────────────────────────────────────

export function Layout({ children }: { children: React.ReactNode }) {
  const matches = useMatches();

  useEffect(() => {
    // Apply current theme and subscribe to future changes without using
    // useSyncExternalStore (via useStore), which would cause hydration mismatches
    // because the server always returns DEFAULT_THEME while the client reads localStorage.
    document.querySelector('html')?.setAttribute('data-theme', themeStore.get());
    return themeStore.subscribe((theme) => {
      document.querySelector('html')?.setAttribute('data-theme', theme);
    });
  }, []);

  // Sync language dir/lang attributes to <html> on client mount and on language changes.
  useEffect(() => {
    const html = document.documentElement;
    const apply = (lang: string) => {
      html.setAttribute('lang', lang);
      html.setAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
    };

    apply(languageStore.get());

    return languageStore.subscribe(apply);
  }, []);

  // Ensure every matched route's CSS chunk is present in the document head.
  //
  // This app renders its <head> via remix-island (a detached React root). When a
  // route is reached through an ACTION REDIRECT (e.g. starting a new project from
  // the home composer, which POSTs to the index action then redirects to /chat/:id),
  // remix-island does not inject that route's own CSS chunk, so the chat messages
  // rendered unstyled until a full page refresh. Here we read each matched route's
  // css list from the Remix client manifest and append any missing <link> so styling
  // is correct for every navigation type.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const manifest = (window as unknown as {
      __remixManifest?: { routes?: Record<string, { css?: string[] }> };
    }).__remixManifest;

    if (!manifest?.routes) return;

    const head = document.head;
    if (!head) return;

    for (const match of matches) {
      const cssList = manifest.routes[match.id]?.css;
      if (!cssList) continue;

      for (const href of cssList) {
        if (!href) continue;
        if (head.querySelector(`link[rel="stylesheet"][href="${href}"]`)) continue;

        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        head.appendChild(link);
      }
    }
  }, [matches]);

  return (
    <>
      {children}
      <ScrollRestoration />
      <Scripts />
    </>
  );
}

export default function App() {
  const { user } = useLoaderData<typeof loader>();
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(user);

  // Keep local session state aligned with loader transitions/navigation.
  useEffect(() => {
    setSessionUser(user);
  }, [user]);

  // Revalidate mutable auth fields (role/accountType/planTier) for active
  // sessions so admin-side type changes propagate without requiring logout.
  useEffect(() => {
    if (!sessionUser || typeof window === 'undefined') {
      return;
    }

    let stopped = false;

    const syncSession = async () => {
      try {
        const res = await fetch('/api/auth/me', {
          cache: 'no-store',
          credentials: 'same-origin',
        });

        if (stopped) {
          return;
        }

        if (res.status === 401) {
          const next = `${window.location.pathname}${window.location.search}`;
          window.location.href = `/login?next=${encodeURIComponent(next)}`;
          return;
        }

        if (!res.ok) {
          return;
        }

        const data = await res.json() as { user?: SessionUser };
        const fresh = data.user;

        if (!fresh || fresh.id !== sessionUser.id) {
          return;
        }

        const changed =
          fresh.role !== sessionUser.role ||
          fresh.accountType !== sessionUser.accountType ||
          fresh.planTier !== sessionUser.planTier;

        if (changed) {
          setSessionUser(fresh);
        }
      } catch {
        // non-fatal; next focus/interval re-checks
      }
    };

    const onFocus = () => { syncSession().catch(() => undefined); };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncSession().catch(() => undefined);
      }
    };

    const timer = window.setInterval(() => {
      syncSession().catch(() => undefined);
    }, 60_000);

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [sessionUser]);

  return (
    <SessionContext.Provider value={sessionUser}>
      <ImpersonationBanner />
      <Outlet />
    </SessionContext.Provider>
  );
}
