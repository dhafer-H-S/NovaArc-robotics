import { createContext, useContext } from 'react';
import type { SessionUser } from 'load-context';

// Lives outside root.tsx so components consumed by root (e.g. ImpersonationBanner)
// can read the session without importing root back — which would form a cycle.
export const SessionContext = createContext<SessionUser | null>(null);

/** Hook to access the authenticated user from any component. Returns null if not logged in. */
export function useSessionUser(): SessionUser | null {
  return useContext(SessionContext);
}
