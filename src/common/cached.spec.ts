import { Cached } from '@/common/cached.js';

function setup() {
  let builds = 0;
  const build = vi.fn(() => Promise.resolve({ build: ++builds }));
  return { build, cache: new Cached(build) };
}

describe('Cached', () => {
  it('builds nothing until the first read', () => {
    expect(setup().build).not.toHaveBeenCalled();
  });

  it('builds once and keeps the value', async () => {
    const { build, cache } = setup();
    const first = await cache.get();
    await expect(cache.get()).resolves.toBe(first);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it('builds once for concurrent reads', async () => {
    const { build, cache } = setup();
    const [a, b, c] = await Promise.all([
      cache.get(),
      cache.get(),
      cache.get(),
    ]);
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it('keeps nothing from a failed build, and the next retries', async () => {
    const { build, cache } = setup();
    build.mockRejectedValueOnce(new Error('down'));
    const reads = await Promise.allSettled([cache.get(), cache.get()]);
    expect(reads.map((read) => read.status)).toEqual(['rejected', 'rejected']);
    expect(build).toHaveBeenCalledTimes(1);

    await expect(cache.get()).resolves.toEqual({ build: 1 });
    await cache.get();
    expect(build).toHaveBeenCalledTimes(2);
  });
});
