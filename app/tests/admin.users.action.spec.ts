import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('~/lib/middleware/auth', () => ({
  requireAuth: vi.fn(),
}));

vi.mock('~/lib/middleware/requireAdmin', () => ({
  requireAdmin: vi.fn(),
}));

vi.mock('~/lib/db/client', () => ({
  execute: vi.fn(),
  newId: vi.fn(),
  queryMany: vi.fn(),
  queryOne: vi.fn(),
  writeAuditEvent: vi.fn(),
}));

vi.mock('~/lib/services/session', () => ({
  ensurePersonalWorkspace: vi.fn(),
  ensureSubscription: vi.fn(),
  ensureUserSettings: vi.fn(),
  invalidateUserSessionCache: vi.fn(),
}));

vi.mock('~/lib/admin/hardDeleteUser', () => ({
  hardDeleteUserAndRelatedData: vi.fn(),
}));

import { hardDeleteUserAndRelatedData } from '~/lib/admin/hardDeleteUser';
import { requireAuth } from '~/lib/middleware/auth';
import { requireAdmin } from '~/lib/middleware/requireAdmin';
import { execute, queryOne, writeAuditEvent } from '~/lib/db/client';
import { invalidateUserSessionCache } from '~/lib/services/session';
import { action } from '~/routes/admin.users';

function makeArgs(form: FormData) {
  const env = {
    DB: {},
    SESSIONS: {},
  } as unknown as Env;

  return {
    request: new Request('https://novaarc.dev/admin/users', {
      method: 'POST',
      body: form,
    }),
    context: {
      cloudflare: { env },
      requestId: 'req_test_1',
    },
  } as any;
}

describe('admin.users action (delete-user)', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(requireAuth).mockResolvedValue({
      id: 'usr_admin_1',
      email: 'admin@novaarc.dev',
      role: 'superadmin',
    } as any);

    vi.mocked(requireAdmin).mockResolvedValue(undefined as any);
    vi.mocked(execute).mockResolvedValue(undefined as any);
    vi.mocked(invalidateUserSessionCache).mockResolvedValue(2 as any);
  });

  it('permanently deletes the target user and their data', async () => {
    vi.mocked(queryOne)
      .mockResolvedValueOnce({ role: 'user' } as any)
      .mockResolvedValueOnce({ count: 3 } as any);
    vi.mocked(hardDeleteUserAndRelatedData).mockResolvedValue({
      deletedProjects: 3,
      removedMemberships: 4,
      removedSessions: 2,
    } as any);
    vi.mocked(writeAuditEvent).mockResolvedValue(undefined);

    const form = new FormData();
    form.set('intent', 'delete-user');
    form.set('userId', 'usr_target_1');

    const data = (await action(makeArgs(form))) as any;

    expect(data.ok).toBe(true);
    expect(data.deleted).toEqual({
      userId: 'usr_target_1',
      deletedProjects: 3,
      removedMemberships: 4,
      removedSessions: 2,
    });
    expect(hardDeleteUserAndRelatedData).toHaveBeenCalledWith(expect.anything(), 'usr_target_1');
    expect(invalidateUserSessionCache).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'usr_target_1');
  });

  it('rejects self-delete', async () => {
    const form = new FormData();
    form.set('intent', 'delete-user');
    form.set('userId', 'usr_admin_1');

    const result = await action(makeArgs(form));
    expect(result).not.toBeInstanceOf(Response);

    const data = result as any;
    expect(data.ok).toBe(false);
    expect(data.error).toMatch(/cannot delete your own account/i);
    expect(queryOne).not.toHaveBeenCalled();
  });

  it('rejects deleting another superadmin', async () => {
    vi.mocked(queryOne).mockResolvedValueOnce({ role: 'superadmin' } as any);

    const form = new FormData();
    form.set('intent', 'delete-user');
    form.set('userId', 'usr_admin_2');

    const result = await action(makeArgs(form));
    expect(result).not.toBeInstanceOf(Response);

    const data = result as any;
    expect(data.ok).toBe(false);
    expect(data.error).toMatch(/cannot delete another superadmin/i);

    expect(hardDeleteUserAndRelatedData).not.toHaveBeenCalled();
  });
});
