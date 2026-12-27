import { Logger } from '@nestjs/common';
import type { ArchiveService } from '@/catalog/archive.service.js';
import { CatalogWarmupService } from '@/catalog/catalog-warmup.service.js';
import type { CatalogService } from '@/catalog/catalog.service.js';
import type { PlayerDirectoryService } from '@/catalog/player-directory.service.js';
import { dropSink, sent, useSink } from '@/observability/reporter.fixtures.js';

afterEach(dropSink);

function setup() {
  const events: string[] = [];
  const build = (name: string) =>
    vi.fn(async () => {
      events.push(`${name} starts`);
      await Promise.resolve();
      events.push(`${name} ends`);
    });
  const overview = build('overview');
  const filterOptions = build('options');
  const current = build('directory');
  const page = build('archive');
  const service = new CatalogWarmupService(
    { overview, filterOptions } as unknown as CatalogService,
    { current } as unknown as PlayerDirectoryService,
    { page } as unknown as ArchiveService,
  );
  return { service, events, overview };
}

describe('CatalogWarmupService', () => {
  const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
  vi.spyOn(Logger.prototype, 'log').mockReturnValue();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it('builds the four one after another', async () => {
    const { service, events } = setup();
    await service.run();
    expect(events).toEqual([
      'overview starts',
      'overview ends',
      'options starts',
      'options ends',
      'directory starts',
      'directory ends',
      'archive starts',
      'archive ends',
    ]);
    expect(error).not.toHaveBeenCalled();
  });

  it('goes on past a failed build and logs only its kind', async () => {
    const { service, events, overview } = setup();
    const send = await useSink();
    overview.mockRejectedValueOnce(new Error('postgres://secret'));
    await expect(service.run()).resolves.toBeUndefined();
    expect(events).toContain('directory ends');
    expect(events).toContain('archive ends');
    expect(error.mock.calls).toEqual([
      ['Could not build the overview (Error)'],
    ]);
    expect(sent(send)).toEqual(['CatalogWarmup Error overview']);
  });
});
