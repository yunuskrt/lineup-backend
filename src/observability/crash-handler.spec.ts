import { Logger } from '@nestjs/common';
import { installCrashHandler } from '@/observability/crash-handler.js';
import { dropSink, useSink } from '@/observability/reporter.fixtures.js';

const EVENTS = ['uncaughtException', 'unhandledRejection'] as const;

describe('installCrashHandler', () => {
  const before = EVENTS.map((event) => process.listeners(event as never));

  afterEach(() => {
    // Vitest keeps its own handlers
    EVENTS.forEach((event, i) => {
      for (const listener of process.listeners(event as never)) {
        if (!before[i].includes(listener)) process.off(event, listener);
      }
    });
    dropSink();
    vi.restoreAllMocks();
  });

  it('logs, reports, waits for the report and exits with 1, once', async () => {
    const order: string[] = [];
    const fatal = vi.spyOn(Logger.prototype, 'fatal').mockImplementation(() => {
      order.push('log');
    });
    const send = vi.fn(() => void order.push('send'));
    await useSink({
      send,
      flush: () => Promise.resolve(order.push('flush')),
    });
    const die = installCrashHandler((code) => order.push(`exit ${code}`));

    await Promise.all([die(new Error('Zlatan')), die(new Error('again'))]);

    expect(order).toEqual(['log', 'send', 'flush', 'exit 1']);
    expect(JSON.stringify([fatal.mock.calls, send.mock.calls])).not.toContain(
      'Zlatan',
    );
  });

  it('exits even when it cannot log', async () => {
    vi.spyOn(Logger.prototype, 'fatal').mockImplementation(() => {
      throw new Error('stdout is gone');
    });
    const exit = vi.fn();

    await installCrashHandler(exit)(new Error('x')).catch(() => undefined);

    expect(exit).toHaveBeenCalledWith(1);
  });
});
