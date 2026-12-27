import { useNavigate } from '@remix-run/react';
import { useEffect } from 'react';
import { useSessionUser } from '~/lib/session-context';
import type { SessionUser } from 'load-context';

/**
 * Returns the current authenticated user, or null if not logged in.
 * Does NOT redirect — use `useRequireAuth` for protected routes.
 */
export function useAuth(): SessionUser | null {
  return useSessionUser();
}

/**
 * Returns the current authenticated user and redirects to /login if not present.
 * Safe to call in any component rendered inside an authenticated route.
 *
 * @param redirectTo - path to redirect back to after login (defaults to current path)
 * @returns SessionUser (guaranteed non-null after mount; null only during SSR flash)
 */
export function useRequireAuth(redirectTo?: string): SessionUser | null {
  const user = useSessionUser();
  const navigate = useNavigate();

  useEffect(() => {
    if (user === null) {
      const to = redirectTo ?? (typeof window !== 'undefined' ? window.location.pathname : '/');
      navigate(`/login?next=${encodeURIComponent(to)}`, { replace: true });
    }
  }, [user, navigate, redirectTo]);

  return user;
}

/**
 * Returns true if the current user has the superadmin role.
 */
export function useIsAdmin(): boolean {
  const user = useSessionUser();
  return user?.role === 'superadmin';
}

/**
 * Returns the current user's plan tier, defaulting to 'free'.
 */
export function usePlanTier(): SessionUser['planTier'] {
  const user = useSessionUser();
  return user?.planTier ?? 'free';
}
