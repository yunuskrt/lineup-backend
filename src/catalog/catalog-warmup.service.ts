import { Injectable, Logger } from '@nestjs/common';
import { ArchiveService } from '@/catalog/archive.service.js';
import { CatalogService } from '@/catalog/catalog.service.js';
import { PlayerDirectoryService } from '@/catalog/player-directory.service.js';
import { reportError } from '@/observability/reporter.js';
import { failureKind } from '@/prisma/save-errors.js';

// A build can freeze a small server for seconds
@Injectable()
export class CatalogWarmupService {
  private readonly logger = new Logger('CatalogWarmup');

  constructor(
    private readonly catalog: CatalogService,
    private readonly directory: PlayerDirectoryService,
    private readonly archive: ArchiveService,
  ) {}

  // One by one; a failed one is built on request
  async run(): Promise<void> {
    const startedAt = performance.now();
    // The overview builds the match pool too
    await this.step('overview', () => this.catalog.overview());
    await this.step('filter options', () => this.catalog.filterOptions());
    await this.step('directory', () => this.directory.current());
    await this.step('archive', () => this.archive.page({ limit: 1 }));
    const ms = Math.round(performance.now() - startedAt);
    this.logger.log(`Warm-up finished in ${ms} ms`);
  }

  private async step(name: string, build: () => Promise<unknown>) {
    try {
      await build();
    } catch (error) {
      this.logger.error(`Could not build the ${name} (${failureKind(error)})`);
      reportError('CatalogWarmup', error, { on: name });
    }
  }
}
