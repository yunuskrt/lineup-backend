import { ApiException } from '@/common/api-exception.js';
import { dropSink, useSink } from '@/observability/reporter.fixtures.js';
import {
  flushReports,
  loadReports,
  REPORT_FLUSH_MS,
  reportError,
  reportProblem,
  type ReportSink,
  setReportLoader,
} from '@/observability/reporter.js';

describe('reporter', () => {
  afterEach(() => {
    dropSink();
    vi.useRealTimers();
  });

  it('keeps and loads nothing without a loader', async () => {
    dropSink();
    reportError('Socket', new Error('x'));
    await loadReports();
    await flushReports();
    const send = await useSink();
    expect(send).not.toHaveBeenCalled();
  });

  it('sends the same failure once, another one too', async () => {
    const send = await useSink();
    const error = new Error('x');
    reportError('DuelPersistence', error);
    reportError('DuelPersistence', error);
    reportError('DuelPersistence', new Error('elsewhere'));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('skips an ApiException, unless it crashed the server', async () => {
    const send = await useSink();
    const error = new ApiException('forbidden', 'Not your turn.');
    reportError('Socket', error);
    expect(send).not.toHaveBeenCalled();
    reportError('Crash', error);
    expect(send).toHaveBeenCalledOnce();
  });

  it('sends a problem with no error by its kind', async () => {
    const send = await useSink();
    reportProblem('DuelNotifier', 'OffContract', 'finished');
    expect(send).toHaveBeenCalledWith({
      where: 'DuelNotifier',
      type: 'OffContract',
      code: null,
      on: 'finished',
      frames: [],
    });
  });

  it('never throws, whatever the sink does', async () => {
    await useSink({
      send: () => {
        throw new Error('down');
      },
      flush: () => Promise.reject(new Error('down')),
    });
    expect(() => reportError('Socket', new Error('x'))).not.toThrow();
    await expect(flushReports()).resolves.toBeUndefined();
  });

  it('never throws, whatever the error does', async () => {
    const send = await useSink();
    const unreadable = new Error('x');
    Object.defineProperty(unreadable, 'name', {
      get: () => {
        throw new Error('no name');
      },
    });
    expect(() => reportError('Socket', unreadable)).not.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it('stops waiting for a flush that never ends', async () => {
    await useSink({ flush: () => new Promise(() => {}) });
    vi.useFakeTimers();
    const ended = vi.fn();
    void flushReports().then(ended);
    await vi.advanceTimersByTimeAsync(REPORT_FLUSH_MS);
    expect(ended).toHaveBeenCalledOnce();
  });

  describe('before the sink is loaded', () => {
    const send = vi.fn();
    const sink: ReportSink = { send, flush: () => Promise.resolve() };

    beforeEach(() => send.mockReset());

    it('holds reports, and sends them once it is', async () => {
      const load = vi.fn(() => Promise.resolve(sink));
      setReportLoader(load);
      reportProblem('Socket', 'First');
      reportProblem('Socket', 'Second');
      expect(load).not.toHaveBeenCalled();

      await Promise.all([loadReports(), loadReports()]);

      expect(load).toHaveBeenCalledOnce();
      expect(send.mock.calls.map(([report]) => report.type)).toEqual([
        'First',
        'Second',
      ]);
    });

    it('holds a few, so memory stays small', async () => {
      setReportLoader(() => Promise.resolve(sink));
      for (let i = 0; i < 50; i++) reportProblem('Socket', `K${i}`);
      await loadReports();
      expect(send).toHaveBeenCalledTimes(20);
    });

    it('loads it before the process ends, only with something to say', async () => {
      const load = vi.fn(() => Promise.resolve(sink));
      setReportLoader(load);
      await flushReports();
      expect(load).not.toHaveBeenCalled();
      reportProblem('Crash', 'Error');
      await flushReports();
      expect(send).toHaveBeenCalledOnce();
    });

    it('gives up for good when it cannot load', async () => {
      const load = vi.fn(() => Promise.reject(new Error('no package')));
      setReportLoader(load);
      reportProblem('Socket', 'First');
      await expect(loadReports()).resolves.toBeUndefined();
      expect(() => reportProblem('Socket', 'Second')).not.toThrow();
      await loadReports();
      expect(load).toHaveBeenCalledOnce();
    });

    it('stops waiting for a load that never ends', async () => {
      vi.useFakeTimers();
      setReportLoader(() => new Promise(() => {}));
      reportProblem('Crash', 'Error');
      const ended = vi.fn();
      void flushReports(500).then(ended);
      await vi.advanceTimersByTimeAsync(499);
      expect(ended).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(ended).toHaveBeenCalledOnce();
    });
  });
});
