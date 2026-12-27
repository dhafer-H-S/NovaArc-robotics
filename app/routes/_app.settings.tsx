/**
 * _app.settings.tsx — Layout route for all /settings/* pages.
 *
 * Nested inside _app.tsx (which enforces auth).
 * Replaces the AppShell with SettingsShell so settings pages get their
 * own dedicated sidebar (Back + section nav) instead of the main nav.
 *
 * Route hierarchy:
 *   _app.tsx                  →  /  (auth guard + workspace data)
 *     _app.settings.tsx       →  /settings  (this file — settings shell)
 *       _app.settings._index  →  /settings        (General)
 *       _app.settings.subscription → /settings/subscription
 *       _app.settings.applications → /settings/applications
 *       _app.settings.cloud        → /settings/cloud
 *       _app.settings.knowledge    → /settings/knowledge
 *       _app.settings.connectors   → /settings/connectors
 *       _app.settings.addons       → /settings/addons
 */
import { Outlet } from '@remix-run/react';
import { SettingsShell } from '~/components/shell/SettingsShell';

export default function SettingsLayout() {
  return (
    <SettingsShell>
      <Outlet />
    </SettingsShell>
  );
}
