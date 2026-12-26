import { Logger } from '@nestjs/common';
import type { DuelPersistenceService } from '@/duel/duel-persistence.service.js';
import type { DuelPlayService } from '@/duel/duel-play.service.js';
import {
  GameShutdownService,
  SHUTDOWN_SAVE_MS,
} from '@/shutdown/game-shutdown.service.js';
import type { SoloService } from '@/solo/solo.service.js';

const never = () => new Promise<void>(() => {});

function setup() {
  const order: string[] = [];
  const left = { runs: 3, duels: 2 };
  const step = (name: string, result?: number) =>
    vi.fn(() => {
      order.push(name);
      return result;
    });
  const saveAll = vi.fn(() => {
    order.push('saveAll');
    left.runs = 1;
    return Promise.resolve();
  });
  const flush = vi.fn(() => {
    order.push('flush');
    left.duels = 0;
    return Promise.resolve();
  });
  const service = new GameShutdownService(
    {
      endAll: step('endAll', 4),
      unsavedCount: () => left.runs,
      saveAll,
    } as unknown as SoloService,
    { closeAll: step('closeAll', 5) } as unknown as DuelPlayService,
    {
      pendingCount: () => left.duels,
      flush,
    } as unknown as DuelPersistenceService,
  );
  const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  return { service, order, saveAll, flush, log };
}

describe('GameShutdownService', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('ends every game before it saves', async () => {
    const ctx = setup();
    await ctx.service.beforeApplicationShutdown();
    expect(ctx.order).toEqual(['closeAll', 'endAll', 'saveAll', 'flush']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('logs one line, with counts only', async () => {
    const ctx = setup();
    await ctx.service.beforeApplicationShutdown();
    expect(ctx.log.mock.calls).toEqual([
      [
        'solo runs: 2 saved, 1 not saved, 4 dropped; ' +
          'duels: 2 saved, 0 not saved, 5 dropped',
      ],
    ]);
  });

  it.each(['saveAll', 'flush'] as const)(
    'stops waiting at the limit when %s never ends',
    async (stuck) => {
      const ctx = setup();
      ctx[stuck].mockImplementation(never);
      const ended = vi.fn();
      void ctx.service.beforeApplicationShutdown().then(ended);

      await vi.advanceTimersByTimeAsync(SHUTDOWN_SAVE_MS - 1);
      expect(ended).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(ended).toHaveBeenCalledOnce();
      // The other kind is still saved
      expect(ctx.saveAll).toHaveBeenCalledOnce();
      expect(ctx.flush).toHaveBeenCalledOnce();
      const count = stuck === 'saveAll' ? '3 not saved' : '2 not saved';
      expect(ctx.log.mock.calls[0][0]).toContain(count);
    },
  );

  it('leaves Render time to close the rest', () => {
    expect(SHUTDOWN_SAVE_MS).toBeLessThan(30_000);
  });
});
