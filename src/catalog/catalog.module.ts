import { Module } from '@nestjs/common';
import { ArchiveService } from '@/catalog/archive.service.js';
import { CatalogWarmupService } from '@/catalog/catalog-warmup.service.js';
import { CatalogController } from '@/catalog/catalog.controller.js';
import { CatalogService } from '@/catalog/catalog.service.js';
import { PlayerDirectoryService } from '@/catalog/player-directory.service.js';
import { MatchesModule } from '@/matches/matches.module.js';

@Module({
  imports: [MatchesModule],
  controllers: [CatalogController],
  providers: [
    ArchiveService,
    CatalogService,
    CatalogWarmupService,
    PlayerDirectoryService,
  ],
})
export class CatalogModule {}
