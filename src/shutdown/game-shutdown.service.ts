import {
  type BeforeApplicationShutdown,
  Injectable,
  Logger,
} from '@nestjs/common';
import { within } from '@/common/within.js';
import { DuelPersistenceService } from '@/duel/duel-persistence.service.js';
import { DuelPlayService } from '@/duel/duel-play.service.js';
import { SoloService } from '@/solo/solo.service.js';

// Render kills the process 30 s after SIGTERM
export const SHUTDOWN_SAVE_MS = 20_000;

// One hook: Nest would add up a limit per module
@Injectable()
export class GameShutdownService implements BeforeApplicationShutdown {
  private readonly logger = new Logger('GameShutdown');

  constructor(
    private readonly solo: SoloService,
    private readonly play: DuelPlayService,
    private readonly duels: DuelPersistenceService,
  ) {}

  async beforeApplicationShutdown(): Promise<void> {
    const droppedDuels = this.play.closeAll();
    const droppedRuns = this.solo.endAll();
    const runs = this.solo.unsavedCount();
    const duels = this.duels.pendingCount();

    await within(
      Promise.all([this.solo.saveAll(), this.duels.flush()]),
      SHUTDOWN_SAVE_MS,
    );

    const line = (name: string, due: number, left: number, dropped: number) =>
      `${name} ${due - left} saved, ${left} not saved, ${dropped} dropped`;
    this.logger.log(
      [
        line('solo runs:', runs, this.solo.unsavedCount(), droppedRuns),
        line('duels:', duels, this.duels.pendingCount(), droppedDuels),
      ].join('; '),
    );
  }
}
