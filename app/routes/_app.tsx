/**
 * _app.tsx — Pathless layout route for all authenticated app pages.
 *
 * Handles:
 *   - Auth enforcement: redirects to /login if no valid session.
 *   - Loading workspace + nav data for AppShell.
 *   - Rendering AppShell with Outlet inside.
 *
 * All routes prefixed with `_app.` are nested here automatically by Remix.
 */
import { redirect } from '@remix-run/cloudflare';
import type { LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Outlet, useLoaderData } from '@remix-run/react';
import { useEffect } from 'react';
import { nanoid } from 'nanoid';
import { queryMany, queryOne } from '~/lib/db/client';
import { listPinnedAgents, type PinnedAgent } from '~/lib/agents/service';
import { requireAuth } from '~/lib/middleware/auth';
import { AppShell } from '~/components/shell/AppShell';
import { themeStore, kTheme, kidsModeStore, teenModeStore } from '~/lib/stores/theme';
import { languageStore } from '~/lib/stores/language';
import type { SessionUser } from 'load-context';

// ── Loader ────────────────────────────────────────────────────────────────────

/** Computes the user's age group from a stored ISO 'YYYY-MM-DD' date of birth. */
function getUserAgeGroup(dob: string | null): 'child' | 'teen' | 'adult' {
  if (!dob) return 'adult';

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);

  if (!match) return 'adult';

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const now = new Date();
  let age = now.getUTCFullYear() - year;

  if (now.getUTCMonth() < month - 1 || (now.getUTCMonth() === month - 1 && now.getUTCDate() < day)) {
    age -= 1;
  }

  if (age < 15) return 'child';
  if (age < 18) return 'teen';

  return 'adult';
}

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  const url = new URL(request.url);

  // requireAuth throws a 401 Response on failure; we redirect to /login instead.
  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    // "/" is the public landing page — serve guests without redirecting.
    if (url.pathname === '/') {
      return { authenticated: false as const, userTheme: null, activeWorkspace: null, availableWorkspaces: [] };
    }
    throw redirect(`/login?next=${encodeURIComponent(url.pathname)}`);
  }

  // Load active workspace + all workspaces in one pass.
  let activeWsRow: { workspace_id: string; name: string; tier: string } | null = null;
  let workspaces: { id: string; name: string; tier: string; is_active: number }[] = [];
  let userTheme: 'light' | 'dark' | 'system' | null = null;
  let pendingNotifCount = 0;
  let isMinor = false;
  let isTeen = false;
  let dobRow: { date_of_birth: string | null; locale: string | null } | null = null;
  let pinnedAgents: PinnedAgent[] = [];

  try {
    const [wsRow, wsRows, settingsRow, notifRow, dobRowResult] = await Promise.all([
      queryOne<{ workspace_id: string; name: string; tier: string }>(
        env.DB,
        `SELECT uaw.workspace_id, w.name, COALESCE(s.tier, 'free') as tier
         FROM user_active_workspace uaw
         JOIN workspaces w ON w.id = uaw.workspace_id
         LEFT JOIN subscriptions s ON s.user_id = w.owner_user_id
         WHERE uaw.user_id = ?`,
        user.id,
      ),
      queryMany<{ id: string; name: string; tier: string; is_active: number }>(
        env.DB,
        `SELECT w.id, w.name, COALESCE(s.tier, 'free') as tier,
                CASE WHEN uaw.workspace_id = w.id THEN 1 ELSE 0 END as is_active
         FROM workspace_members wm
         JOIN workspaces w ON w.id = wm.workspace_id
         LEFT JOIN subscriptions s ON s.user_id = w.owner_user_id
         LEFT JOIN user_active_workspace uaw ON uaw.user_id = wm.user_id
         WHERE wm.user_id = ?
         ORDER BY w.created_at ASC`,
        user.id,
      ),
      queryOne<{ general_json: string | null }>(
        env.DB,
        `SELECT general_json FROM user_settings WHERE user_id = ?`,
        user.id,
      ),
      queryOne<{ cnt: number }>(
        env.DB,
        `SELECT COUNT(*) as cnt FROM notifications WHERE user_id = ? AND read = 0`,
        user.id,
      ),
      queryOne<{ date_of_birth: string | null; locale: string | null }>(
        env.DB,
        `SELECT date_of_birth, locale FROM users WHERE id = ?`,
        user.id,
      ),
    ]);
    activeWsRow = wsRow;
    workspaces = wsRows;
    pendingNotifCount = notifRow?.cnt ?? 0;
    dobRow = dobRowResult;
    pinnedAgents = await listPinnedAgents(env, user.id).catch(() => []);
    const ageGroup = getUserAgeGroup(dobRow?.date_of_birth ?? null);
    isMinor = ageGroup === 'child';
    isTeen = ageGroup === 'teen';
    // Parse saved theme preference
    if (settingsRow?.general_json) {
      try {
        const parsed = JSON.parse(settingsRow.general_json) as Record<string, unknown>;
        if (['light', 'dark', 'system'].includes(parsed.theme as string)) {
          userTheme = parsed.theme as 'light' | 'dark' | 'system';
        }
      } catch {}
    }
  } catch (err) {
    console.error('[_app loader] D1 query failed:', err instanceof Error ? err.message : String(err));
    // Return safe defaults so the UI still renders; workspace data is non-critical
  }

  const dbLang: 'en' | 'ar' = dobRow?.locale === 'ar' ? 'ar' : 'en';

  return {
    authenticated: true as const,
    userTheme,
    isMinor,
    isTeen,
    lang: dbLang,
    appUser: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      role: user.role,
      accountType: user.accountType,
      planTier: user.planTier,
    } satisfies SessionUser,
    activeWorkspace: activeWsRow
      ? { id: activeWsRow.workspace_id, name: activeWsRow.name, planTier: activeWsRow.tier }
      : null,
    availableWorkspaces: workspaces.map((w) => ({
      id: w.id,
      name: w.name,
      planTier: w.tier,
      isActive: Boolean(w.is_active),
    })),
    pendingNotifCount,
    pinnedAgents,
  };
}

// ── Layout component ──────────────────────────────────────────────────────────

export default function AppLayout() {
  const data = useLoaderData<typeof loader>();

  // On first load in a new browser, sync the user's saved DB theme to localStorage
  useEffect(() => {
    if (data.authenticated && data.userTheme && !localStorage.getItem(kTheme)) {
      const theme = data.userTheme;
      const effectiveTheme: 'light' | 'dark' =
        theme === 'system'
          ? window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
          : theme;
      localStorage.setItem(kTheme, effectiveTheme);
      themeStore.set(effectiveTheme);
      document.documentElement.setAttribute('data-theme', effectiveTheme);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Apply yellow (under-15) or blue (15-17) accent theme based on age group.
  useEffect(() => {
    const html = document.documentElement;
    const isKid = data.authenticated && (data as { isMinor?: boolean }).isMinor;
    const teen = data.authenticated && (data as { isTeen?: boolean }).isTeen;

    if (isKid) {
      html.setAttribute('data-kids', 'true');
      html.removeAttribute('data-teen');
      kidsModeStore.set(true);
      teenModeStore.set(false);
    } else if (teen) {
      html.setAttribute('data-teen', 'true');
      html.removeAttribute('data-kids');
      kidsModeStore.set(false);
      teenModeStore.set(true);
    } else {
      html.removeAttribute('data-kids');
      html.removeAttribute('data-teen');
      kidsModeStore.set(false);
      teenModeStore.set(false);
    }

    return () => {
      html.removeAttribute('data-kids');
      html.removeAttribute('data-teen');
      kidsModeStore.set(false);
      teenModeStore.set(false);
    };
  }, [data.authenticated, (data as { isMinor?: boolean }).isMinor, (data as { isTeen?: boolean }).isTeen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync DB language preference into cookie + store so the UI and SSR match after login.
  useEffect(() => {
    if (!data.authenticated) return;

    const dbLang = (data as { lang?: 'en' | 'ar' }).lang ?? 'en';
    const cookieLang = document.cookie.match(/(?:^|;\s*)na_lang=([^;]+)/)?.[1];

    if (dbLang !== cookieLang) {
      const maxAge = 365 * 24 * 60 * 60;
      document.cookie = `na_lang=${dbLang}; path=/; samesite=lax; max-age=${maxAge}`;
      languageStore.set(dbLang);
    }
  }, [data.authenticated, (data as { lang?: string }).lang]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data.authenticated) {
    return <Outlet />;
  }

  return (
    <AppShell user={data.appUser} activeWorkspace={data.activeWorkspace} availableWorkspaces={data.availableWorkspaces} pendingNotifCount={data.pendingNotifCount} pinnedAgents={data.pinnedAgents}>
      <Outlet />
    </AppShell>
  );
}
