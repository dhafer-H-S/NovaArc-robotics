import { describe, expect, it, vi } from 'vitest';
import { requireAuth } from './auth';

type FirstHandler = (sql: string, args: unknown[]) => unknown;

type RunCall = { sql: string; args: unknown[] };

function createDbMock(firstHandler: FirstHandler, runCalls?: RunCall[]) {
  return {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            first: async <T>() => firstHandler(sql, args) as T,
            all: async <T>() => ({ results: [] as T[] }),
            run: async () => {
              runCalls?.push({ sql, args });
              return { success: true };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
}

describe('requireAuth', () => {
  it('uses DB user role/plan even if KV cache contains stale role', async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();

    const db = createDbMock((sql) => {
      if (sql.includes('FROM sessions')) {
        return { id: 'sess_1', user_id: 'usr_1', expires_at: expiresAt };
      }
      if (sql.includes('FROM users')) {
        return {
          id: 'usr_1',
          email: 'user@example.com',
          display_name: 'User',
          avatar_url: null,
          role: 'user',
          account_type: 'standard',
          status: 'active',
        };
      }
      if (sql.includes('FROM subscriptions')) {
        return { tier: 'free' };
      }
      return null;
    });

    const kvPut = vi.fn().mockResolvedValue(undefined);
    const env = {
      DB: db,
      SESSIONS: {
        get: vi
          .fn()
          .mockResolvedValue(
            JSON.stringify({
              id: 'usr_1',
              email: 'user@example.com',
              displayName: 'User',
              role: 'superadmin', // stale cache value
              accountType: 'demo',
              planTier: 'enterprise',
              expiresAt,
            }),
          ),
        put: kvPut,
        delete: vi.fn().mockResolvedValue(undefined),
      },
    } as unknown as Env;

    const request = new Request('https://example.test/x', {
      headers: { Cookie: 'na_session=sess_1' },
    });

    const user = await requireAuth(request, env, 'req_1');

    expect(user.role).toBe('user');
    expect(user.planTier).toBe('free');
    expect(user.accountType).toBe('standard');
    expect(kvPut).toHaveBeenCalledTimes(1);
  });
});
