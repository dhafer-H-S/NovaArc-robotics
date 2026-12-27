import { type PlatformProxy } from 'wrangler';

type Cloudflare = Omit<PlatformProxy<Env>, 'dispose'>;

/** Session user attached to every authenticated request */
export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  role: 'user' | 'superadmin';
  accountType: 'standard' | 'demo';
  planTier: 'free' | 'core' | 'pro' | 'teams' | 'enterprise' | 'demo';

  /**
   * Set only when a super admin is impersonating this user ("view as user").
   * Carries the real admin's identity so the UI can show an exit banner and the
   * server can audit actions taken while impersonating. Absent/null otherwise.
   */
  impersonatedBy?: { id: string; email: string } | null;
}

declare module '@remix-run/cloudflare' {
  interface AppLoadContext {
    cloudflare: Cloudflare;
    /** Shortcut to context.cloudflare.env.DB */
    db: D1Database;
    /** Shortcut to context.cloudflare.env.SESSIONS */
    sessions: KVNamespace;
    /** Shortcut to context.cloudflare.env.R2 */
    r2: R2Bucket;
    /** Authenticated user — null for unauthenticated requests */
    user: SessionUser | null;
    /** Unique request ID for tracing */
    requestId: string;
  }
}
