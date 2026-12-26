import { Module } from '@nestjs/common';
import { DuelModule } from '@/duel/duel.module.js';
import { GameShutdownService } from '@/shutdown/game-shutdown.service.js';
import { SoloModule } from '@/solo/solo.module.js';

@Module({
  imports: [SoloModule, DuelModule],
  providers: [GameShutdownService],
})
export class ShutdownModule {}
