import { describe, expect, it, vi } from 'vitest';
import { action } from '../routes/api.projects.$id.deploy';

type FirstHandler = (sql: string, args: unknown[]) => unknown;
type AllHandler = (sql: string, args: unknown[]) => unknown[];
type RunCall = { sql: string; args: unknown[] };

function createDbMock(firstHandler: FirstHandler, allHandler: AllHandler, runCalls: RunCall[]) {
  return {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            first: async <T>() => firstHandler(sql, args) as T,
            all: async <T>() => ({ results: allHandler(sql, args) as T[] }),
            run: async () => {
              runCalls.push({ sql, args });
              return { success: true };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
}

function createAuthRows() {
  return {
    session: {
      id: 'sess_1',
      user_id: 'usr_1',
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    },
    user: {
      id: 'usr_1',
      email: 'user@example.com',
      display_name: 'User',
      avatar_url: null,
      role: 'user',
      account_type: 'standard',
      status: 'active',
    },
    sub: { tier: 'free' },
  };
}

describe('api.projects.$id.deploy', () => {
  it('enforces monthly deployment limit server-side', async () => {
    const runs: RunCall[] = [];
    const auth = createAuthRows();

    const db = createDbMock(
      (sql) => {
        if (sql.includes('FROM sessions')) return auth.session;
        if (sql.includes('FROM users')) return auth.user;
        if (sql.includes('SELECT tier FROM subscriptions')) return auth.sub;
        if (sql.includes('SELECT id FROM projects WHERE id = ? AND owner_user_id = ?')) return { id: 'p_1' };
        if (sql.includes('FROM user_usage_monthly')) {
          return {
            user_id: 'usr_1',
            usage_month: '2099-01',
            ai_tokens_used: 0,
            projects_created: 0,
            deployments_created: 10,
            bonus_ai_tokens: 0,
            reset_count: 0,
          };
        }
        return null;
      },
      () => [],
      runs,
    );

    const r2Put = vi.fn().mockResolvedValue(undefined);

    const env = {
      DB: db,
      R2: {
        list: vi.fn().mockResolvedValue({ objects: [], truncated: false }),
        put: r2Put,
        get: vi.fn().mockResolvedValue(null),
        head: vi.fn().mockResolvedValue({ key: 'projects/p_1/site/current/index.html' }),
        delete: vi.fn().mockResolvedValue(undefined),
      },
      SESSIONS: {
        get: vi.fn().mockResolvedValue(null),
        put: vi.fn().mockResolvedValue(undefined),
        delete: vi.fn().mockResolvedValue(undefined),
      },
      PUBLIC_APP_URL: 'https://novaarc.dev',
    } as unknown as Env;

    const request = new Request('https://novaarc.dev/api/projects/p_1/deploy', {
      method: 'POST',
      headers: {
        Cookie: 'na_session=sess_1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ files: { 'index.html': '<html>ok</html>' }, visibility: 'public' }),
    });

    const response = await action({
      request,
      params: { id: 'p_1' },
      context: { cloudflare: { env } },
    } as any);

    expect(response.status).toBe(402);
    const body = await response.text();
    expect(body).toContain('deployments per month');
    expect(r2Put).not.toHaveBeenCalled();
  });

  it('returns a stable site URL and stores files under fixed current prefix', async () => {
    const runs: RunCall[] = [];
    const auth = createAuthRows();

    const db = createDbMock(
      (sql) => {
        if (sql.includes('FROM sessions')) return auth.session;
        if (sql.includes('FROM users')) return auth.user;
        if (sql.includes('SELECT tier FROM subscriptions')) return auth.sub;
        if (sql.includes('SELECT id FROM projects WHERE id = ? AND owner_user_id = ?')) return { id: 'p_1' };
        if (sql.includes('FROM user_usage_monthly')) {
          return {
            user_id: 'usr_1',
            usage_month: '2099-01',
            ai_tokens_used: 0,
            projects_created: 0,
            deployments_created: 0,
            bonus_ai_tokens: 0,
            reset_count: 0,
          };
        }
        if (sql.includes('COUNT(*) as n FROM project_deploys WHERE project_id = ?')) return { n: 0 };
        if (sql.includes('COUNT(DISTINCT pd.project_id)')) return { n: 0 };
        if (sql.includes('SELECT files_r2_key, files_json, messages_r2_key FROM projects WHERE id = ?')) {
          return { files_r2_key: null, files_json: null, messages_r2_key: null };
        }
        return null;
      },
      (sql) => {
        if (sql.includes('SELECT id, r2_prefix FROM project_deploys')) return [];
        return [];
      },
      runs,
    );

    const r2Put = vi.fn().mockResolvedValue(undefined);

    const env = {
      DB: db,
      R2: {
        list: vi.fn().mockResolvedValue({ objects: [], truncated: false }),
        put: r2Put,
        get: vi.fn().mockResolvedValue(null),
        head: vi.fn().mockResolvedValue({ key: 'projects/p_1/site/current/index.html' }),
        delete: vi.fn().mockResolvedValue(undefined),
      },
      SESSIONS: {
        get: vi.fn().mockResolvedValue(null),
        put: vi.fn().mockResolvedValue(undefined),
        delete: vi.fn().mockResolvedValue(undefined),
      },
      PUBLIC_APP_URL: 'https://novaarc.dev',
    } as unknown as Env;

    const request = new Request('https://novaarc.dev/api/projects/p_1/deploy', {
      method: 'POST',
      headers: {
        Cookie: 'na_session=sess_1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        files: {
          'assets/app.js': 'console.log("ok")',
          'index.html': '<!doctype html><html></html>',
        },
        visibility: 'public',
      }),
    });

    const response = await action({
      request,
      params: { id: 'p_1' },
      context: { cloudflare: { env } },
    } as any);

    expect(response.status).toBe(200);
    const body = await response.json() as { url: string };
    expect(body.url).toBe('https://novaarc.dev/site/p_1/');

    const deployInsert = runs.find((r) => r.sql.includes('INSERT INTO project_deploys'));
    expect(deployInsert).toBeTruthy();
    expect(deployInsert?.args[2]).toBe('https://novaarc.dev/site/p_1/');
    expect(deployInsert?.args[3]).toBe('projects/p_1/site/current');

    expect(r2Put).toHaveBeenCalled();
    const firstKey = r2Put.mock.calls[0][0] as string;
    expect(firstKey.startsWith('projects/p_1/site/current/')).toBe(true);
  });
});
