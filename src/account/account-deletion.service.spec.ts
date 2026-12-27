import {
  AccountDeletionService,
  WRONG_PASSWORD,
} from '@/account/account-deletion.service.js';
import type { AuthFlowService } from '@/auth/auth-flow.service.js';
import { ApiException } from '@/common/api-exception.js';
import type { User } from '@/contract/auth.js';
import type { DuelExitService } from '@/duel/duel-exit.service.js';
import type { PrismaService } from '@/prisma/prisma.service.js';
import type { SoloService } from '@/solo/solo.service.js';

const MEMBER: User = {
  id: 'u-1',
  handle: 'fan_05',
  isGuest: false,
  emailVerified: true,
  tier: 'free',
};
const GUEST: User = { ...MEMBER, isGuest: true, emailVerified: false };
const HEADERS = new Headers();
const SIGNED_OUT = { data: null, cookies: ['gone'], authToken: null };

type Options = { rows?: { is_anonymous: boolean }[]; failure?: Error };

function setup({ rows = [{ is_anonymous: false }], failure }: Options = {}) {
  const steps: string[] = [];
  const step = (name: string) =>
    vi.fn<(query: unknown) => Promise<void>>(() => {
      steps.push(name);
      return Promise.resolve();
    });
  const tx = {
    $queryRaw: vi.fn(() => {
      steps.push('lock');
      return Promise.resolve(rows);
    }),
    gameSession: { deleteMany: step('solo games') },
    guess: { updateMany: step('guesses') },
    gameParticipant: { updateMany: step('seats') },
    user: {
      delete: vi.fn(() => {
        steps.push('user');
        return failure ? Promise.reject(failure) : Promise.resolve();
      }),
    },
  };
  const isPasswordOf = vi.fn((_: string, password: string) =>
    Promise.resolve(password === 'correct-horse'),
  );
  const service = new AccountDeletionService(
    {
      $transaction: (run: (client: typeof tx) => Promise<void>) => run(tx),
    } as unknown as PrismaService,
    {
      isPasswordOf,
      signOut: vi.fn(() => {
        steps.push('cookie');
        return Promise.resolve(SIGNED_OUT);
      }),
    } as unknown as AuthFlowService,
    { forget: () => steps.push('solo live') } as unknown as SoloService,
    { leave: () => steps.push('duel live') } as unknown as DuelExitService,
  );
  return { service, steps, tx, isPasswordOf };
}

const refusal = (action: Promise<unknown>) =>
  action.then(
    () => null,
    (error: unknown) => (error as ApiException).error,
  );

const REFUSED = {
  code: 'invalid_input',
  message: WRONG_PASSWORD,
  retryAfterMs: null,
};

describe('AccountDeletionService', () => {
  it('erases the database first, then live games, then the cookie', async () => {
    const { service, steps } = setup();
    await expect(
      service.delete(MEMBER, { password: 'correct-horse' }, HEADERS),
    ).resolves.toEqual(SIGNED_OUT);
    expect(steps).toEqual([
      'lock',
      'solo games',
      'guesses',
      'seats',
      'user',
      'solo live',
      'duel live',
      'cookie',
    ]);
  });

  it('deletes solo games, and only empties the seat in duels', async () => {
    const { service, tx } = setup();
    await service.delete(MEMBER, { password: 'correct-horse' }, HEADERS);
    expect(tx.gameSession.deleteMany).toHaveBeenCalledWith({
      where: { mode: 'solo', participants: { some: { userId: 'u-1' } } },
    });
    expect(tx.guess.updateMany).toHaveBeenCalledWith({
      where: { round: { participant: { userId: 'u-1' } } },
      data: { text: '-' },
    });
    expect(tx.gameParticipant.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u-1' },
      data: { userId: null },
    });
  });

  it.each([
    ['a wrong', { password: 'wrong-horse' }],
    ['a missing', {}],
    ['an empty', { password: '' }],
  ])('refuses %s password, touching nothing', async (_, body) => {
    const { service, steps } = setup();
    expect(await refusal(service.delete(MEMBER, body, HEADERS))).toEqual(
      REFUSED,
    );
    expect(steps).toEqual([]);
  });

  it('asks a guest for no password', async () => {
    const { service, steps, isPasswordOf } = setup({
      rows: [{ is_anonymous: true }],
    });
    await service.delete(GUEST, {}, HEADERS);
    expect(isPasswordOf).not.toHaveBeenCalled();
    expect(steps).toContain('user');
  });

  it('refuses a guest who was upgraded meanwhile', async () => {
    const { service, steps } = setup();
    expect(await refusal(service.delete(GUEST, {}, HEADERS))).toEqual(REFUSED);
    expect(steps).toEqual(['lock']);
  });

  it('succeeds when a parallel request deleted it first', async () => {
    const { service, steps } = setup({ rows: [] });
    await expect(service.delete(GUEST, {}, HEADERS)).resolves.toEqual(
      SIGNED_OUT,
    );
    expect(steps).not.toContain('user');
  });

  it('leaves live games alone when the transaction fails', async () => {
    const { service, steps } = setup({ failure: new Error('timeout') });
    await expect(
      service.delete(MEMBER, { password: 'correct-horse' }, HEADERS),
    ).rejects.toThrow('timeout');
    expect(steps).not.toContain('solo live');
    expect(steps).not.toContain('duel live');
    expect(steps).not.toContain('cookie');
  });
});
