import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { assertProjectOwner } from '../src/security/project-access';

function envWithOwner(owner: string | null) {
  const env = {
    DB: {
      prepare: (sql: string) => ({
        bind: (...values: unknown[]) => ({
          first: async () => {
            expect(sql).toContain('id = ? AND account_id = ?');
            expect(values).toEqual(['project-1', 'account-1']);
            return owner === values[1] ? { id: values[0] } : null;
          },
        }),
      }),
    },
  } as unknown as Env;
  return env;
}

describe('project account isolation', () => {
  it('allows the owning account', async () => {
    await expect(assertProjectOwner(envWithOwner('account-1'), 'project-1', 'account-1')).resolves.toBeUndefined();
  });

  it('returns the same not-found result for another account and unknown projects', async () => {
    await expect(assertProjectOwner(envWithOwner('account-2'), 'project-1', 'account-1')).rejects.toMatchObject({
      status: 404,
      message: 'Project not found',
    });
    await expect(assertProjectOwner(envWithOwner(null), 'project-1', 'account-1')).rejects.toMatchObject({
      status: 404,
      message: 'Project not found',
    });
  });
});
