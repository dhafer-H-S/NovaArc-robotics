/**
 * _app.settings._index.tsx — General settings page (route: /settings)
 *
 * Spec: 08-settings-general.md
 * Data: user_settings.general_json (D1), upserted on each change.
 * Settings: theme, showTokenUsageInChat, soundNotification, defaultModel,
 *           editorLineWrapping, showOpenSourceDesignSystems
 */
import { json, redirect } from '@remix-run/cloudflare';
import type { ActionFunctionArgs, LoaderFunctionArgs } from '@remix-run/cloudflare';
import { Form, useActionData, useLoaderData, useNavigation, useSearchParams } from '@remix-run/react';
import { useEffect, useState } from 'react';
import { nanoid } from 'nanoid';
import { requireAuth } from '~/lib/middleware/auth';
import { queryOne, execute } from '~/lib/db/client';
import { classNames } from '~/utils/classNames';
import { themeStore, kTheme } from '~/lib/stores/theme';
import {
  getProjectDbPreferenceCounts,
  getUserDbPreference,
  setUserDefaultDbPreference,
  type DbProvider,
} from '~/lib/db-provider';

// ── Types ─────────────────────────────────────────────────────────────────────

interface GeneralSettings {
  theme: 'light' | 'dark' | 'system';
  showTokenUsageInChat: boolean;
  soundNotification: boolean;
  defaultModel: string;
  editorLineWrapping: boolean;
  showOpenSourceDesignSystems: boolean;
}

const DEFAULTS: GeneralSettings = {
  theme: 'dark',
  showTokenUsageInChat: true,
  soundNotification: false,
  defaultModel: 'standard',
  editorLineWrapping: true,
  showOpenSourceDesignSystems: true,
};

function parseSettings(json: string | null): GeneralSettings {
  if (!json) return DEFAULTS;
  try {
    return { ...DEFAULTS, ...JSON.parse(json) };
  } catch {
    return DEFAULTS;
  }
}

// ── Loader ────────────────────────────────────────────────────────────────────

export async function loader({ request, context }: LoaderFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const [row, dbPref, dbCounts] = await Promise.all([
    queryOne<{ general_json: string | null }>(
      env.DB,
      `SELECT general_json FROM user_settings WHERE user_id = ?`,
      user.id,
    ),
    getUserDbPreference(env, user.id),
    getProjectDbPreferenceCounts(env, user.id),
  ]);

  return json({
    settings: parseSettings(row?.general_json ?? null),
    dbPreference: dbPref.defaultDbProvider,
    dbPreferenceConfirmed: dbPref.dbPreferenceConfirmed,
    hasSavedSupabaseCredentials: Boolean(dbPref.supabaseUrl && dbPref.supabaseAnonKey),
    dbCounts,
  });
}

// ── Action ────────────────────────────────────────────────────────────────────

export async function action({ request, context }: ActionFunctionArgs) {
  const env = context.cloudflare.env;
  const requestId = context.requestId ?? nanoid(12);

  let user;
  try {
    user = await requireAuth(request, env, requestId);
  } catch {
    throw redirect('/login');
  }

  const fd = await request.formData();
  const intent = String(fd.get('intent') ?? '').trim();

  if (intent === 'setDefaultDbProvider') {
    const value = String(fd.get('defaultDbProvider') ?? '').trim();
    const provider: DbProvider | null = value === 'novarc' || value === 'supabase' ? value : null;
    const supabaseUrl = String(fd.get('supabaseUrl') ?? '').trim() || null;
    const supabaseAnonKey = String(fd.get('supabaseAnonKey') ?? '').trim() || null;

    const existingPref = await getUserDbPreference(env, user.id);
    const hasStoredSupabaseCreds = Boolean(existingPref.supabaseUrl && existingPref.supabaseAnonKey);

    if (provider === 'supabase' && (!supabaseUrl || !supabaseAnonKey) && !hasStoredSupabaseCreds) {
      return json({ ok: false, error: 'Supabase URL and anon key are required when setting Supabase as default.' }, { status: 400 });
    }

    await setUserDefaultDbPreference({
      env,
      userId: user.id,
      provider,
      supabaseUrl,
      supabaseAnonKey,
      confirmed: true,
    });

    throw redirect('/settings?updated=dbPreference');
  }

  // Load current settings and merge patch
  const row = await queryOne<{ general_json: string | null }>(
    env.DB,
    `SELECT general_json FROM user_settings WHERE user_id = ?`,
    user.id,
  );
  const current = parseSettings(row?.general_json ?? null);

  const patch: Partial<GeneralSettings> = {};

  // Parse the submitted field (one field at a time for optimistic auto-save)
  const field = fd.get('field') as string | null;

  if (field === 'theme') {
    const v = fd.get('theme') as string;
    if (['light', 'dark', 'system'].includes(v)) patch.theme = v as GeneralSettings['theme'];
    else return json({ ok: false, error: 'Invalid theme value' }, { status: 400 });
  } else if (field === 'showTokenUsageInChat') {
    patch.showTokenUsageInChat = fd.get('showTokenUsageInChat') === 'true';
  } else if (field === 'soundNotification') {
    patch.soundNotification = fd.get('soundNotification') === 'true';
  } else if (field === 'defaultModel') {
    const v = fd.get('defaultModel') as string;
    if (['standard', 'performance', 'turbo'].includes(v)) patch.defaultModel = v;
    else return json({ ok: false, error: 'Invalid model' }, { status: 400 });
  } else if (field === 'editorLineWrapping') {
    patch.editorLineWrapping = fd.get('editorLineWrapping') === 'true';
  } else if (field === 'showOpenSourceDesignSystems') {
    patch.showOpenSourceDesignSystems = fd.get('showOpenSourceDesignSystems') === 'true';
  } else {
    return json({ ok: false, error: 'Unknown field' }, { status: 400 });
  }

  const merged = JSON.stringify({ ...current, ...patch });

  await execute(
    env.DB,
    `INSERT INTO user_settings (user_id, general_json) VALUES (?, ?)
     ON CONFLICT (user_id) DO UPDATE SET general_json = excluded.general_json`,
    user.id,
    merged,
  );

  return json({ ok: true, settings: { ...current, ...patch } });
}

// ── Sub-components ────────────────────────────────────────────────────────────

function SectionHeading({ title }: { title: string }) {
  return (
    <h2 className="text-xs font-semibold uppercase tracking-wider text-novaArc-elements-textSecondary mb-1 mt-6 first:mt-0">
      {title}
    </h2>
  );
}

interface SettingRowProps {
  label: string;
  description?: string;
  children: React.ReactNode;
}

function SettingRow({ label, description, children }: SettingRowProps) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 border-b border-novaArc-elements-borderColor last:border-0">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-novaArc-elements-textPrimary">{label}</p>
        {description && (
          <p className="text-xs text-novaArc-elements-textSecondary mt-0.5">{description}</p>
        )}
      </div>
      <div className="flex-shrink-0">{children}</div>
    </div>
  );
}

interface ToggleProps {
  name: string;
  checked: boolean;
  onChange?: (val: boolean) => void;
}

function Toggle({ name, checked, onChange }: ToggleProps) {
  return (
    <button
      type="submit"
      name={name}
      value={checked ? 'false' : 'true'}
      aria-checked={checked}
      role="switch"
      className={classNames(
        'relative w-10 h-5 rounded-full transition-colors duration-200',
        checked ? 'bg-accent' : 'bg-novaArc-elements-background-depth-3 border border-novaArc-elements-borderColor',
      )}
    >
      <span
        className={classNames(
          'absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200',
          checked ? 'translate-x-5' : 'translate-x-0',
        )}
      />
    </button>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function SettingsGeneralPage() {
  const { settings, dbPreference, dbCounts, hasSavedSupabaseCredentials } = useLoaderData<typeof loader>();
  const actionData = useActionData<{ ok: boolean; error?: string }>();
  const navigation = useNavigation();
  const [searchParams] = useSearchParams();
  const saving = navigation.state === 'submitting';
  const [showDbModal, setShowDbModal] = useState(false);
  const [nextDbProvider, setNextDbProvider] = useState<'' | 'novarc' | 'supabase'>(dbPreference ?? '');

  // Delete account modal state
  const [deleteStep, setDeleteStep] = useState<'idle' | 'intent' | 'confirm'>('idle');
  const [deleteToken, setDeleteToken] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  // Sync DB theme to browser localStorage/store on mount so it persists across sessions
  useEffect(() => {
    const dbTheme = settings.theme;
    const effectiveTheme: 'light' | 'dark' =
      dbTheme === 'system'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
        : dbTheme;
    localStorage.setItem(kTheme, effectiveTheme);
    themeStore.set(effectiveTheme);
    document.documentElement.setAttribute('data-theme', effectiveTheme);
  }, [settings.theme]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setNextDbProvider(dbPreference ?? '');
  }, [dbPreference]);

  return (
    <div className="max-w-2xl mx-auto px-6 py-8">
      <div className="mb-6">
        <h1 className="text-xl font-bold text-novaArc-elements-textPrimary">General</h1>
        <p className="text-sm text-novaArc-elements-textSecondary mt-1">
          Appearance and day-to-day behavior preferences.
        </p>
      </div>

      {actionData?.ok === false && (
        <div className="mb-4 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
          {actionData.error}
        </div>
      )}

      {/* Appearance & Notifications */}
      <SectionHeading title="Appearance & notifications" />
      <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-4 divide-y divide-novaArc-elements-borderColor">
        <SettingRow label="Theme" description="Sets the color theme across the app.">
          <Form method="post">
            <input type="hidden" name="field" value="theme" />
            <select
              name="theme"
              defaultValue={settings.theme}
              onChange={(e) => {
                const newTheme = e.target.value as 'light' | 'dark' | 'system';
                // Apply client-side immediately so the user sees the change at once
                const effectiveTheme: 'light' | 'dark' =
                  newTheme === 'system'
                    ? window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
                    : newTheme;
                localStorage.setItem(kTheme, effectiveTheme);
                themeStore.set(effectiveTheme);
                document.documentElement.setAttribute('data-theme', effectiveTheme);
                // Persist to DB via form submit
                e.target.form?.requestSubmit();
              }}
              disabled={saving}
              className="text-sm px-2 py-1.5 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 disabled:opacity-50"
            >
              <option value="light">Light</option>
              <option value="dark">Dark</option>
              <option value="system">System</option>
            </select>
          </Form>
        </SettingRow>

        <SettingRow label="Sound notifications" description="Play sounds for important events.">
          <Form method="post">
            <input type="hidden" name="field" value="soundNotification" />
            <Toggle name="soundNotification" checked={settings.soundNotification} />
          </Form>
        </SettingRow>
      </div>

      {/* Chat */}
      <SectionHeading title="Chat" />
      <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-4 divide-y divide-novaArc-elements-borderColor">
        <SettingRow
          label="Show token usage in chat"
          description="Display token counts alongside each message."
        >
          <Form method="post">
            <input type="hidden" name="field" value="showTokenUsageInChat" />
            <Toggle name="showTokenUsageInChat" checked={settings.showTokenUsageInChat} />
          </Form>
        </SettingRow>

        <SettingRow
          label="Default model"
          description="Applied to newly created projects only."
        >
          <Form method="post">
            <input type="hidden" name="field" value="defaultModel" />
            <select
              name="defaultModel"
              defaultValue={settings.defaultModel}
              onChange={(e) => e.target.form?.requestSubmit()}
              disabled={saving}
              className="text-sm px-2 py-1.5 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary focus:outline-none focus:border-accent/60 disabled:opacity-50"
            >
              <option value="standard">Standard</option>
              <option value="performance">Performance</option>
              <option value="turbo">Turbo</option>
            </select>
          </Form>
        </SettingRow>
      </div>

      {/* Code */}
      <SectionHeading title="Code" />
      <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-4 divide-y divide-novaArc-elements-borderColor">
        <SettingRow label="Editor line wrapping" description="Wrap long lines in the code editor.">
          <Form method="post">
            <input type="hidden" name="field" value="editorLineWrapping" />
            <Toggle name="editorLineWrapping" checked={settings.editorLineWrapping} />
          </Form>
        </SettingRow>
      </div>

      {/* Design systems */}
      <SectionHeading title="Design systems" />
      <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-4 divide-y divide-novaArc-elements-borderColor">
        <SettingRow
          label="Show open-source design systems"
          description="Include open-source component libraries in design system suggestions."
        >
          <Form method="post">
            <input type="hidden" name="field" value="showOpenSourceDesignSystems" />
            <Toggle name="showOpenSourceDesignSystems" checked={settings.showOpenSourceDesignSystems} />
          </Form>
        </SettingRow>
      </div>

      {/* Database */}
      <SectionHeading title="Database" />
      <div className="rounded-xl border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 px-4 py-4">
        {searchParams.get('updated') === 'dbPreference' && (
          <div className="mb-3 rounded-lg border border-green-500/30 bg-green-500/10 px-3 py-2 text-xs text-green-400">
            Database default saved.
          </div>
        )}

        <p className="text-sm font-medium text-novaArc-elements-textPrimary mb-1">Default database provider</p>
        <p className="text-xs text-novaArc-elements-textSecondary">
          Current default:{' '}
          <span className="text-novaArc-elements-textPrimary font-medium">
            {dbPreference === 'novarc' ? 'NovaArc DB' : dbPreference === 'supabase' ? 'Supabase' : 'Not set'}
          </span>
        </p>
        <p className="text-xs text-novaArc-elements-textSecondary mt-1">
          {dbCounts.inheritCount} projects use this default · {dbCounts.overrideCount} projects have custom database settings
        </p>

        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowDbModal(true)}
            className="px-3 py-1.5 rounded-lg border border-novaArc-elements-borderColor text-sm text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
          >
            Change
          </button>
        </div>
      </div>

      {showDbModal && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-lg mx-4 bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-2xl shadow-2xl">
            <div className="px-5 py-4 border-b border-novaArc-elements-borderColor flex items-center justify-between">
              <h2 className="text-base font-semibold text-novaArc-elements-textPrimary">Change default database</h2>
              <button
                onClick={() => setShowDbModal(false)}
                className="flex items-center justify-center w-7 h-7 rounded-lg text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
              >
                <div className="i-ph:x text-sm" />
              </button>
            </div>

            <Form method="post" className="px-5 py-5 space-y-3">
              <input type="hidden" name="intent" value="setDefaultDbProvider" />

              <label className="flex items-start gap-3 rounded-lg px-3 py-2.5 border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 cursor-pointer">
                <input
                  type="radio"
                  name="defaultDbProvider"
                  value="novarc"
                  checked={nextDbProvider === 'novarc'}
                  onChange={() => setNextDbProvider('novarc')}
                  className="mt-0.5 accent-violet-500"
                />
                <div>
                  <p className="text-sm font-medium text-novaArc-elements-textPrimary">NovaArc DB</p>
                  <p className="text-xs text-novaArc-elements-textSecondary">Built-in provider for all inherited projects.</p>
                </div>
              </label>

              <label className="flex items-start gap-3 rounded-lg px-3 py-2.5 border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 cursor-pointer">
                <input
                  type="radio"
                  name="defaultDbProvider"
                  value="supabase"
                  checked={nextDbProvider === 'supabase'}
                  onChange={() => setNextDbProvider('supabase')}
                  className="mt-0.5 accent-violet-500"
                />
                <div>
                  <p className="text-sm font-medium text-novaArc-elements-textPrimary">Supabase</p>
                  <p className="text-xs text-novaArc-elements-textSecondary">Use a shared Supabase URL and anon key for inherited projects.</p>
                </div>
              </label>

              <label className="flex items-start gap-3 rounded-lg px-3 py-2.5 border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 cursor-pointer">
                <input
                  type="radio"
                  name="defaultDbProvider"
                  value=""
                  checked={nextDbProvider === ''}
                  onChange={() => setNextDbProvider('')}
                  className="mt-0.5 accent-violet-500"
                />
                <div>
                  <p className="text-sm font-medium text-novaArc-elements-textPrimary">Ask once per project</p>
                  <p className="text-xs text-novaArc-elements-textSecondary">No default provider. Nova will request setup only when unresolved.</p>
                </div>
              </label>

              {nextDbProvider === 'supabase' && (
                <div className="space-y-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 p-3">
                  {!hasSavedSupabaseCredentials && (
                    <p className="text-[11px] text-amber-300">
                      Enter your Supabase URL + anon key. They are encrypted before storage.
                    </p>
                  )}
                  <input
                    type="url"
                    name="supabaseUrl"
                    placeholder="https://your-project.supabase.co"
                    className="w-full text-sm px-2 py-1.5 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary"
                  />
                  <input
                    type="text"
                    name="supabaseAnonKey"
                    placeholder="supabase anon key"
                    className="w-full text-sm px-2 py-1.5 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-1 text-novaArc-elements-textPrimary"
                  />
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowDbModal(false)}
                  className="px-3 py-1.5 rounded-lg text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-1.5 rounded-lg text-sm bg-accent text-white hover:opacity-90 disabled:opacity-50"
                >
                  Save
                </button>
              </div>
            </Form>
          </div>
        </div>
      )}

      {/* Danger zone */}
      <SectionHeading title="Danger zone" />
      <div className="rounded-xl border border-red-500/30 bg-red-500/5 px-4">
        <SettingRow
          label="Delete account"
          description="Permanently delete your account and all data. This cannot be undone."
        >
          <button
            type="button"
            onClick={() => { setDeleteStep('intent'); setDeleteError(''); }}
            className="px-3 py-1.5 rounded-lg text-sm text-red-400 border border-red-500/40 hover:bg-red-500/10 transition-colors"
          >
            Delete account
          </button>
        </SettingRow>
      </div>

      {/* Delete account modal */}
      {deleteStep !== 'idle' && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-md mx-4 bg-novaArc-elements-background-depth-1 border border-novaArc-elements-borderColor rounded-2xl shadow-2xl">
            <div className="px-5 py-4 border-b border-novaArc-elements-borderColor flex items-center justify-between">
              <h2 className="text-base font-semibold text-novaArc-elements-textPrimary">Delete account</h2>
              <button
                onClick={() => { setDeleteStep('idle'); setDeleteError(''); setDeleteToken(''); }}
                className="flex items-center justify-center w-7 h-7 rounded-lg text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary hover:bg-novaArc-elements-item-backgroundActive transition-colors"
              >
                <div className="i-ph:x text-sm" />
              </button>
            </div>

            <div className="px-5 py-5">
              {deleteStep === 'intent' && (
                <>
                  <div className="flex items-start gap-3 mb-4">
                    <div className="i-ph:warning-circle text-red-400 text-xl shrink-0 mt-0.5" />
                    <p className="text-sm text-novaArc-elements-textSecondary">
                      This will permanently delete your account, all your projects, and associated data.{' '}
                      <strong className="text-novaArc-elements-textPrimary">This action cannot be undone.</strong>
                    </p>
                  </div>
                  {deleteError && (
                    <p className="mb-3 text-xs text-red-400">{deleteError}</p>
                  )}
                  <div className="flex justify-end gap-2">
                    <button
                      onClick={() => { setDeleteStep('idle'); setDeleteError(''); }}
                      className="px-3 py-1.5 rounded-lg text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={async () => {
                        setDeleteLoading(true);
                        setDeleteError('');
                        try {
                          const res = await fetch('/api/me/account/delete-intent', { method: 'POST' });
                          if (!res.ok) { setDeleteError('Failed to initiate deletion. Please try again.'); return; }
                          const data = await res.json() as { confirmationToken?: string };
                          if (data.confirmationToken) setDeleteToken(data.confirmationToken);
                          setDeleteStep('confirm');
                        } catch {
                          setDeleteError('Network error. Please try again.');
                        } finally {
                          setDeleteLoading(false);
                        }
                      }}
                      disabled={deleteLoading}
                      className="px-4 py-1.5 rounded-lg text-sm bg-red-500 text-white hover:bg-red-600 transition-colors disabled:opacity-40"
                    >
                      {deleteLoading ? 'Sending…' : 'Continue'}
                    </button>
                  </div>
                </>
              )}

              {deleteStep === 'confirm' && (
                <>
                  <p className="text-sm text-novaArc-elements-textSecondary mb-4">
                    Enter your confirmation token to permanently delete your account.
                    {deleteToken && (
                      <>
                        {' '}For testing, your token is:{' '}
                        <code className="text-xs bg-novaArc-elements-background-depth-2 px-1.5 py-0.5 rounded text-accent break-all">
                          {deleteToken}
                        </code>
                      </>
                    )}
                  </p>
                  <input
                    type="text"
                    placeholder="Paste confirmation token…"
                    value={deleteToken}
                    onChange={(e) => setDeleteToken(e.target.value)}
                    className="w-full mb-3 px-3 py-2 rounded-lg border border-novaArc-elements-borderColor bg-novaArc-elements-background-depth-2 text-sm text-novaArc-elements-textPrimary placeholder:text-novaArc-elements-textSecondary focus:outline-none focus:border-red-500/60"
                  />
                  {deleteError && (
                    <p className="mb-3 text-xs text-red-400">{deleteError}</p>
                  )}
                  <div className="flex justify-end gap-2">
                    <button
                      onClick={() => { setDeleteStep('idle'); setDeleteError(''); setDeleteToken(''); }}
                      className="px-3 py-1.5 rounded-lg text-sm text-novaArc-elements-textSecondary hover:text-novaArc-elements-textPrimary transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={async () => {
                        if (!deleteToken.trim()) { setDeleteError('Please enter the confirmation token.'); return; }
                        setDeleteLoading(true);
                        setDeleteError('');
                        try {
                          const res = await fetch('/api/me/account/delete-confirm', {
                            method: 'DELETE',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ confirmationToken: deleteToken.trim() }),
                          });
                          if (res.ok || res.status === 204) {
                            window.location.href = '/';
                          } else {
                            const err = await res.json() as { error?: string };
                            setDeleteError(err.error ?? 'Deletion failed. Please try again.');
                          }
                        } catch {
                          setDeleteError('Network error. Please try again.');
                        } finally {
                          setDeleteLoading(false);
                        }
                      }}
                      disabled={deleteLoading}
                      className="px-4 py-1.5 rounded-lg text-sm bg-red-500 text-white hover:bg-red-600 transition-colors disabled:opacity-40"
                    >
                      {deleteLoading ? 'Deleting…' : 'Delete my account'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
