import { execute, queryOne } from '~/lib/db/client';

export type DbProvider = 'novarc' | 'supabase';
export type ProjectDbProvider = DbProvider | 'inherit';

interface UserDbPreferenceRow {
  default_db_provider: string | null;
  supabase_url_encrypted: string | null;
  supabase_anon_key_encrypted: string | null;
  db_preference_confirmed: number | null;
  db_preference_set_at: string | null;
}

interface ProjectDbPreferenceRow {
  db_provider: string | null;
  supabase_url_override_encrypted: string | null;
  supabase_anon_key_override_encrypted: string | null;
}

interface LegacySettingsRow {
  general_json: string | null;
}

export interface ResolvedDbProvider {
  resolvedProvider: DbProvider | null;
  projectProvider: ProjectDbProvider;
  userDefaultProvider: DbProvider | null;
  dbPreferenceConfirmed: boolean;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
}

export interface DbPreferenceCounts {
  inheritCount: number;
  overrideCount: number;
  novarcProjects: number;
  supabaseProjects: number;
}

function normalizeDbProvider(value: unknown): DbProvider | null {
  return value === 'novarc' || value === 'supabase' ? value : null;
}

function normalizeProjectProvider(value: unknown): ProjectDbProvider {
  if (value === 'novarc' || value === 'supabase' || value === 'inherit') {
    return value;
  }

  return 'inherit';
}

function parseLegacyDefaultDb(generalJson: string | null | undefined): DbProvider | null {
  if (!generalJson) {
    return null;
  }

  try {
    const parsed = JSON.parse(generalJson) as Record<string, unknown>;
    return normalizeDbProvider(parsed.defaultDb);
  } catch {
    return null;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';

  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }

  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
}

async function deriveEncryptionKey(secret: string): Promise<CryptoKey> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));

  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptValue(secret: string, value: string): Promise<string> {
  const key = await deriveEncryptionKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(value),
  );

  const cipherBytes = new Uint8Array(cipher);
  const payload = new Uint8Array(iv.length + cipherBytes.length);

  payload.set(iv, 0);
  payload.set(cipherBytes, iv.length);

  return bytesToBase64(payload);
}

async function decryptValue(secret: string, payload: string | null | undefined): Promise<string | null> {
  if (!payload) {
    return null;
  }

  try {
    const bytes = base64ToBytes(payload);

    if (bytes.length <= 12) {
      return null;
    }

    const iv = bytes.slice(0, 12);
    const ciphertext = bytes.slice(12);
    const key = await deriveEncryptionKey(secret);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext,
    );

    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

async function loadLegacyDefaultDb(env: Env, userId: string): Promise<DbProvider | null> {
  const row = await queryOne<LegacySettingsRow>(
    env.DB,
    'SELECT general_json FROM user_settings WHERE user_id = ?',
    userId,
  ).catch(() => null);

  return parseLegacyDefaultDb(row?.general_json ?? null);
}

export async function getUserDbPreference(env: Env, userId: string): Promise<{
  defaultDbProvider: DbProvider | null;
  dbPreferenceConfirmed: boolean;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  dbPreferenceSetAt: string | null;
}> {
  const row = await queryOne<UserDbPreferenceRow>(
    env.DB,
    `SELECT default_db_provider, supabase_url_encrypted, supabase_anon_key_encrypted,
            db_preference_confirmed, db_preference_set_at
     FROM users
     WHERE id = ?`,
    userId,
  ).catch(() => null);

  const defaultDbProvider = normalizeDbProvider(row?.default_db_provider ?? null);
  const legacyDefault = defaultDbProvider ? null : await loadLegacyDefaultDb(env, userId);
  const effectiveProvider = defaultDbProvider ?? legacyDefault;

  const dbPreferenceConfirmed =
    (row?.db_preference_confirmed ?? 0) === 1 ||
    effectiveProvider !== null;

  const supabaseUrl = await decryptValue(env.SESSION_SECRET, row?.supabase_url_encrypted ?? null);
  const supabaseAnonKey = await decryptValue(env.SESSION_SECRET, row?.supabase_anon_key_encrypted ?? null);

  return {
    defaultDbProvider: effectiveProvider,
    dbPreferenceConfirmed,
    supabaseUrl,
    supabaseAnonKey,
    dbPreferenceSetAt: row?.db_preference_set_at ?? null,
  };
}

export async function getProjectDbPreference(env: Env, projectId: string): Promise<{
  dbProvider: ProjectDbProvider;
  supabaseUrlOverride: string | null;
  supabaseAnonKeyOverride: string | null;
}> {
  const row = await queryOne<ProjectDbPreferenceRow>(
    env.DB,
    `SELECT db_provider, supabase_url_override_encrypted, supabase_anon_key_override_encrypted
     FROM projects
     WHERE id = ?`,
    projectId,
  ).catch(() => null);

  const dbProvider = normalizeProjectProvider(row?.db_provider ?? 'inherit');
  const supabaseUrlOverride = await decryptValue(env.SESSION_SECRET, row?.supabase_url_override_encrypted ?? null);
  const supabaseAnonKeyOverride = await decryptValue(env.SESSION_SECRET, row?.supabase_anon_key_override_encrypted ?? null);

  return {
    dbProvider,
    supabaseUrlOverride,
    supabaseAnonKeyOverride,
  };
}

export async function resolveDbProvider(env: Env, projectId: string, userId: string): Promise<ResolvedDbProvider> {
  const [projectPref, userPref] = await Promise.all([
    getProjectDbPreference(env, projectId),
    getUserDbPreference(env, userId),
  ]);

  const resolvedProvider =
    projectPref.dbProvider !== 'inherit' ? projectPref.dbProvider : userPref.defaultDbProvider;

  const supabaseUrl =
    projectPref.dbProvider === 'supabase'
      ? projectPref.supabaseUrlOverride ?? userPref.supabaseUrl
      : userPref.supabaseUrl;

  const supabaseAnonKey =
    projectPref.dbProvider === 'supabase'
      ? projectPref.supabaseAnonKeyOverride ?? userPref.supabaseAnonKey
      : userPref.supabaseAnonKey;

  return {
    resolvedProvider,
    projectProvider: projectPref.dbProvider,
    userDefaultProvider: userPref.defaultDbProvider,
    dbPreferenceConfirmed: userPref.dbPreferenceConfirmed,
    supabaseUrl,
    supabaseAnonKey,
  };
}

export async function setUserDefaultDbPreference(params: {
  env: Env;
  userId: string;
  provider: DbProvider | null;
  supabaseUrl?: string | null;
  supabaseAnonKey?: string | null;
  confirmed?: boolean;
}): Promise<void> {
  const { env, userId, provider, supabaseUrl, supabaseAnonKey, confirmed = true } = params;

  const encryptedUrl =
    typeof supabaseUrl === 'string' && supabaseUrl.trim().length > 0
      ? await encryptValue(env.SESSION_SECRET, supabaseUrl.trim())
      : null;

  const encryptedAnon =
    typeof supabaseAnonKey === 'string' && supabaseAnonKey.trim().length > 0
      ? await encryptValue(env.SESSION_SECRET, supabaseAnonKey.trim())
      : null;

  await execute(
    env.DB,
    `UPDATE users
     SET default_db_provider = ?,
         db_preference_confirmed = ?,
         db_preference_set_at = datetime('now'),
         supabase_url_encrypted = COALESCE(?, supabase_url_encrypted),
         supabase_anon_key_encrypted = COALESCE(?, supabase_anon_key_encrypted),
         updated_at = datetime('now')
     WHERE id = ?`,
    provider,
    confirmed ? 1 : 0,
    encryptedUrl,
    encryptedAnon,
    userId,
  );

  const settings = await queryOne<LegacySettingsRow>(
    env.DB,
    'SELECT general_json FROM user_settings WHERE user_id = ?',
    userId,
  ).catch(() => null);

  let current: Record<string, unknown> = {};
  if (settings?.general_json) {
    try {
      current = JSON.parse(settings.general_json) as Record<string, unknown>;
    } catch {
      current = {};
    }
  }

  if (provider) {
    current.defaultDb = provider;
  } else {
    delete current.defaultDb;
  }

  await execute(
    env.DB,
    `INSERT INTO user_settings (user_id, general_json, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET general_json = excluded.general_json, updated_at = datetime('now')`,
    userId,
    JSON.stringify(current),
  ).catch(() => undefined);
}

export async function rememberUserSupabaseCredentials(
  env: Env,
  userId: string,
  supabaseUrl: string,
  supabaseAnonKey: string,
): Promise<void> {
  const encryptedUrl = await encryptValue(env.SESSION_SECRET, supabaseUrl.trim());
  const encryptedAnon = await encryptValue(env.SESSION_SECRET, supabaseAnonKey.trim());

  await execute(
    env.DB,
    `UPDATE users
     SET supabase_url_encrypted = ?,
         supabase_anon_key_encrypted = ?,
         updated_at = datetime('now')
     WHERE id = ?`,
    encryptedUrl,
    encryptedAnon,
    userId,
  ).catch(() => undefined);
}

export async function setProjectDbProvider(params: {
  env: Env;
  projectId: string;
  provider: ProjectDbProvider;
  supabaseUrlOverride?: string | null;
  supabaseAnonKeyOverride?: string | null;
}): Promise<void> {
  const { env, projectId, provider, supabaseUrlOverride, supabaseAnonKeyOverride } = params;

  const encryptedUrl =
    typeof supabaseUrlOverride === 'string' && supabaseUrlOverride.trim().length > 0
      ? await encryptValue(env.SESSION_SECRET, supabaseUrlOverride.trim())
      : null;

  const encryptedAnon =
    typeof supabaseAnonKeyOverride === 'string' && supabaseAnonKeyOverride.trim().length > 0
      ? await encryptValue(env.SESSION_SECRET, supabaseAnonKeyOverride.trim())
      : null;

  await execute(
    env.DB,
    `UPDATE projects
     SET db_provider = ?,
         supabase_url_override_encrypted = CASE
           WHEN ? IS NOT NULL THEN ?
           WHEN ? = 'supabase' THEN supabase_url_override_encrypted
           ELSE NULL
         END,
         supabase_anon_key_override_encrypted = CASE
           WHEN ? IS NOT NULL THEN ?
           WHEN ? = 'supabase' THEN supabase_anon_key_override_encrypted
           ELSE NULL
         END,
         updated_at = datetime('now')
     WHERE id = ?`,
    provider,
    encryptedUrl,
    encryptedUrl,
    provider,
    encryptedAnon,
    encryptedAnon,
    provider,
    projectId,
  );
}

export async function getProjectDbPreferenceCounts(env: Env, userId: string): Promise<DbPreferenceCounts> {
  const row = await queryOne<{
    inherit_count: number;
    override_count: number;
    novarc_count: number;
    supabase_count: number;
  }>(
    env.DB,
    `SELECT
       SUM(CASE WHEN db_provider = 'inherit' THEN 1 ELSE 0 END) AS inherit_count,
       SUM(CASE WHEN db_provider != 'inherit' THEN 1 ELSE 0 END) AS override_count,
       SUM(CASE WHEN db_provider = 'novarc' THEN 1 ELSE 0 END) AS novarc_count,
       SUM(CASE WHEN db_provider = 'supabase' THEN 1 ELSE 0 END) AS supabase_count
     FROM projects
     WHERE owner_user_id = ?
       AND status != 'deleted'`,
    userId,
  ).catch(() => null);

  return {
    inheritCount: Number(row?.inherit_count ?? 0),
    overrideCount: Number(row?.override_count ?? 0),
    novarcProjects: Number(row?.novarc_count ?? 0),
    supabaseProjects: Number(row?.supabase_count ?? 0),
  };
}
