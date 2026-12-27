import { Logger } from '@nestjs/common';
import { AccountCleanupService } from '@/account/account-cleanup.service.js';
import { dropSink, sent, useSink } from '@/observability/reporter.fixtures.js';
import type { PrismaService } from '@/prisma/prisma.service.js';

const NOW = Date.UTC(2027, 0, 10);
const DAY_MS = 24 * 60 * 60_000;

type Delete = (query: unknown) => Promise<{ count: number }>;

function setup(failure?: Error) {
  const sessions = vi.fn<Delete>(() =>
    failure ? Promise.reject(failure) : Promise.resolve({ count: 3 }),
  );
  const users = vi.fn<Delete>(() => Promise.resolve({ count: 2 }));
  const service = new AccountCleanupService(
    {
      session: { deleteMany: sessions },
      user: { deleteMany: users },
    } as unknown as PrismaService,
    { now: () => NOW },
  );
  return { service, sessions, users };
}

describe('AccountCleanupService', () => {
  afterEach(() => {
    dropSink();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('deletes expired sessions, then guests nobody can return to', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    const { service, sessions, users } = setup();
    await service.run();

    expect(sessions).toHaveBeenCalledWith({
      where: { expiresAt: { lt: new Date(NOW) } },
    });
    expect(users).toHaveBeenCalledWith({
      where: {
        isAnonymous: true,
        createdAt: { lt: new Date(NOW - DAY_MS) },
        participants: { none: {} },
        sessions: { none: {} },
      },
    });
    expect(log).toHaveBeenCalledWith(
      'Deleted 3 expired sessions, 2 unused guests',
    );
  });

  it('logs and reports a failure, and never throws', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const send = await useSink();
    const { service } = setup(new Error('row 42 of fan@lineup.gg'));

    await expect(service.run()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith('Clean-up failed (Error)');
    expect(sent(send)).toEqual(['AccountCleanup Error']);
  });

  it('runs at the start, then daily until the server stops', async () => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    const { service, sessions } = setup();
    await service.start();
    expect(sessions).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(sessions).toHaveBeenCalledTimes(2);

    service.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(DAY_MS);
    expect(sessions).toHaveBeenCalledTimes(2);
  });
});
