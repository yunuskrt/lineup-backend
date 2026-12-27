import { Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { flushReports } from '@/observability/reporter.js';

// After the games: this step follows their saves
@Injectable()
export class ReportFlushService implements OnApplicationShutdown {
  onApplicationShutdown(): Promise<void> {
    return flushReports();
  }
}

@Module({ providers: [ReportFlushService] })
export class ObservabilityModule {}
