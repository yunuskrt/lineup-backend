import type { Prisma } from '@/generated/prisma/client.js';
import { ERASED_TEXT, lockLiveUsers } from '@/users/live-users.js';

function txWith(rows: { id: string }[]) {
  const $queryRaw = vi.fn<
    (sql: TemplateStringsArray, ids: string[]) => Promise<typeof rows>
  >(() => Promise.resolve(rows));
  return {
    $queryRaw,
    tx: { $queryRaw } as unknown as Prisma.TransactionClient,
  };
}

describe('lockLiveUsers', () => {
  it('returns only the players who still exist', async () => {
    const { tx, $queryRaw } = txWith([{ id: 'amy' }]);
    expect(await lockLiveUsers(tx, ['zed', 'amy'])).toEqual(new Set(['amy']));
    expect($queryRaw.mock.calls[0][1]).toEqual(['zed', 'amy']);
  });

  it('returns no one when all are deleted', async () => {
    const { tx } = txWith([]);
    expect(await lockLiveUsers(tx, ['zed'])).toEqual(new Set());
  });

  it('locks in id order, so two saves never wait on each other', async () => {
    const { tx, $queryRaw } = txWith([]);
    await lockLiveUsers(tx, ['zed']);
    expect($queryRaw.mock.calls[0][0].join('?')).toMatch(
      /ORDER BY id FOR KEY SHARE/,
    );
  });
});

describe('ERASED_TEXT', () => {
  it('fits the guess text rule: trimmed, 1 to 64 characters', () => {
    expect(ERASED_TEXT.trim()).toBe(ERASED_TEXT);
    expect(ERASED_TEXT).toHaveLength(1);
  });
});
