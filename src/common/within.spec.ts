import { within } from '@/common/within.js';

describe('within', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is true once the work ends, leaving no timer', async () => {
    await expect(within(Promise.resolve('done'), 1_000)).resolves.toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is false at the limit, not before', async () => {
    const ended = vi.fn();
    void within(new Promise(() => {}), 1_000).then(ended);
    await vi.advanceTimersByTimeAsync(999);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toHaveBeenCalledWith(false);
  });

  it('swallows a failure that comes after the limit', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    let fail: (error: Error) => void = () => {};
    const work = new Promise((_, reject) => (fail = reject));
    const result = within(work, 1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(result).resolves.toBe(false);

    vi.useRealTimers();
    fail(new Error('late'));
    await new Promise((resolve) => setTimeout(resolve, 5));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('passes a failure on, leaving no timer', async () => {
    const work = Promise.reject(new Error('down'));
    await expect(within(work, 1_000)).rejects.toThrow('down');
    expect(vi.getTimerCount()).toBe(0);
  });
});
