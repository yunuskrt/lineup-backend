import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';
import { CLOCK, type Clock } from '@/common/clock.js';
import { reportError } from '@/observability/reporter.js';
import { PrismaService } from '@/prisma/prisma.service.js';
import { failureKind } from '@/prisma/save-errors.js';

const DAY_MS = 24 * 60 * 60_000;

// Nobody can return to a guest with no session
@Injectable()
export class AccountCleanupService implements OnModuleDestroy {
  private readonly logger = new Logger('AccountCleanup');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // Called after the warm-up; never in tests
  async start(): Promise<void> {
    this.timer = setInterval(() => void this.run(), DAY_MS);
    // Never keeps the process alive on its own
    this.timer.unref();
    await this.run();
  }

  async run(): Promise<void> {
    const now = this.clock.now();
    try {
      // Expired rows still hold an IP address
      const sessions = await this.prisma.session.deleteMany({
        where: { expiresAt: { lt: new Date(now) } },
      });
      const guests = await this.prisma.user.deleteMany({
        where: {
          isAnonymous: true,
          createdAt: { lt: new Date(now - DAY_MS) },
          participants: { none: {} },
          sessions: { none: {} },
        },
      });
      this.logger.log(
        `Deleted ${sessions.count} expired sessions, ${guests.count} unused guests`,
      );
    } catch (error) {
      this.logger.error(`Clean-up failed (${failureKind(error)})`);
      reportError('AccountCleanup', error);
    }
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }
}
