/**
 * ImpersonationBanner — floating "viewing as user" indicator.
 *
 * Rendered app-wide from root. Visible only while a super admin is impersonating
 * another user (SessionUser.impersonatedBy is set). The Exit control clears the
 * impersonation cookie and returns the admin to the users list.
 */
import { Form } from '@remix-run/react';
import { useSessionUser } from '~/lib/session-context';

export function ImpersonationBanner() {
  const user = useSessionUser();

  if (!user?.impersonatedBy) {
    return null;
  }

  return (
    <div className="fixed bottom-4 left-1/2 z-[9999] -translate-x-1/2">
      <div className="flex items-center gap-3 rounded-full border border-amber-400/50 bg-amber-500 px-4 py-2 text-sm text-amber-950 shadow-lg shadow-amber-900/30">
        <span className="i-ph:eye text-base" aria-hidden />
        <span className="whitespace-nowrap">
          Viewing as <strong>{user.displayName}</strong>
          <span className="hidden sm:inline"> ({user.email})</span>
        </span>
        <Form method="post" action="/api/impersonate/stop" reloadDocument>
          <button
            type="submit"
            className="rounded-full bg-amber-950/15 px-3 py-1 text-xs font-semibold transition-colors hover:bg-amber-950/25"
          >
            Exit
          </button>
        </Form>
      </div>
    </div>
  );
}
