<!--
DATABASE PREFERENCE DIAGNOSIS (completed before implementation changes)

Diagnosis 1 — Settings Storage
1) Where default is written:
   - Settings → Applications (`_app.settings.applications.tsx`, intent `setDefaultDb`) calls `setUserDefaultDbPreference(...)`.
   - Settings → General (`_app.settings._index.tsx`, intent `setDefaultDbProvider`) also calls `setUserDefaultDbPreference(...)`.
   - DB writes land on `users` table columns:
     - `default_db_provider`
     - `db_preference_confirmed`
     - `db_preference_set_at`
     - optional encrypted creds: `supabase_url_encrypted`, `supabase_anon_key_encrypted`
   - Legacy mirror also updates `user_settings.general_json.defaultDb`.

2) Supabase credentials storage:
   - Project connect endpoint (`api.projects.$id.supabase.ts`) saves project config in R2 (`projects/{id}/supabase.json`).
   - Account-level remembered creds are persisted via `rememberUserSupabaseCredentials(...)` into:
     - `users.supabase_url_encrypted`
     - `users.supabase_anon_key_encrypted`
   - Encryption uses AES-GCM with key derived from `SESSION_SECRET` (in `app/lib/db-provider.ts`).

3) user_settings vs users:
   - Active runtime preference source is `users` columns.
   - `user_settings.general_json` is still used as legacy fallback/mirror.

4) local/session overrides:
   - No `localStorage` or `sessionStorage` key for DB preference found.
   - Preference mismatch is not from client storage override.

Diagnosis 2 — Project Runtime
1) New project init:
   - Project creation routes insert `projects.db_provider = 'inherit'`.
   - No automatic per-project DB materialization is performed at project creation time.

2) Does runtime read saved preference?
   - Chat loader and `api.chat.ts` call `resolveDbProvider(...)`, so backend prompt context can see defaults.
   - BUT UI connection states (toolbar/database panel) do not use resolved preference.

3) Exact trigger for “Add a Database to your Project”:
   - `DatabasePanel.tsx` computes `isConnected = supabase.connected || novaDb.connected`.
   - Both are initialized from per-project endpoints only:
     - `/api/projects/:id/supabase`
     - `/api/projects/:id/novadb`
   - If both return false, panel renders Add Database screen.

4) Project-level field behavior:
   - `projects.db_provider` exists and defaults to `inherit`.
   - UI does not hydrate from `inherit -> user default` resolution, causing false-disconnected rendering.

Diagnosis 3 — Preview/Workbench Disconnect
1) Component rendering Add DB screen:
   - `app/components/workbench/DatabasePanel.tsx`.

2) Data source used:
   - Reads only project-specific R2 connection presence through `/supabase` and `/novadb` endpoints.
   - Does not consult resolved user default provider.

3) State init issue:
   - Local state starts as disconnected (`useState({ connected:false })`) and only updates from the two project endpoints.
   - No server-hydrated resolved db config source exists.

Diagnosis 4 — Toolbar Connect DB button
1) Condition:
   - `Workbench.client.tsx` shows “Connect DB” whenever `!supabaseConnected && !novadbConnected`.

2) Source parity with panel:
   - Yes, same two per-project endpoints are used.

3) Boolean gating field:
   - Local booleans `supabaseConnected`, `novadbConnected` (not resolved provider state).

Root cause summary
- The settings preference is saved correctly in DB.
- Runtime UI uses a different source of truth (project-level connection files only), without resolving `project override -> user default -> fallback`.
- Therefore users with default provider set still see disconnected prompts until a separate per-project connection artifact exists.
-->

# Database Preference Diagnosis

The root issue is a source-of-truth split:

- **Settings writes user default correctly** to `users.default_db_provider` (+ encrypted Supabase creds).
- **Workbench DB UI reads only project connection artifacts** (`supabase.json`/`novadb.json`) and ignores resolved user defaults.

This creates the visible mismatch:

- Settings says default is configured.
- Database panel + toolbar still show “Add Database / Connect DB”.

The fix must unify all runtime DB state through one resolver and one API endpoint used by all DB-related UI and chat initialization paths.
