import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AccountCleanupService } from '@/account/account-cleanup.service.js';
import { AppModule } from '@/app.module.js';
import { CatalogWarmupService } from '@/catalog/catalog-warmup.service.js';
import { applyCors } from '@/config/cors.js';
import { loadEnv } from '@/config/load-env.js';
import { formatEnvIssues } from '@/config/parse-env.js';
import { applyTrustProxy } from '@/config/proxy.js';
import { setupDocs } from '@/docs/setup-docs.js';
import { LineupIoAdapter } from '@/duel/socket.adapter.js';
import { installCrashHandler } from '@/observability/crash-handler.js';
import { jsonLogger } from '@/observability/json-logger.js';
import {
  flushReports,
  LAST_WORDS_LOAD_MS,
  loadReports,
  reportError,
} from '@/observability/reporter.js';
import { requestLog } from '@/observability/request-log.js';
import { prepareSentry } from '@/observability/sentry.js';

async function bootstrap() {
  const isProduction = process.env.NODE_ENV === 'production';
  // Before the first line, so every line is JSON
  if (isProduction) Logger.overrideLogger(jsonLogger());
  const env = loadEnv();
  if (!env.success) {
    new Logger('Config').error(formatEnvIssues(env.error));
    process.exitCode = 1;
    return;
  }

  prepareSentry(env.data);
  // In development Node's own crash text is more use
  if (isProduction) installCrashHandler();

  // AuthModule parses bodies, skipping /api/auth
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    // Else Nest exits by itself, before the report
    abortOnError: false,
    ...(isProduction && { logger: jsonLogger() }),
  });
  // First, so refused requests get a line too
  if (isProduction) app.use(requestLog(new Logger('Http')));
  // Rate limits key on req.ip (B35)
  applyTrustProxy(app, env.data);
  // SIGTERM saves games, then exits with code 0
  app.enableShutdownHooks([], { useProcessExit: true });
  applyCors(app, env.data);
  // Sockets share the port, origin checked
  app.useWebSocketAdapter(new LineupIoAdapter(app, env.data));
  setupDocs(app);
  await app.listen(env.data.PORT);
  // Now, not in the middle of a duel (B26)
  void app
    .get(CatalogWarmupService)
    .run()
    .then(loadReports)
    .then(() => app.get(AccountCleanupService).start());
}

try {
  await bootstrap();
} catch (error) {
  // e.g. the database is unreachable at startup
  const reason = error instanceof Error ? error.message : String(error);
  new Logger('Bootstrap').error(`Startup failed: ${reason.trim()}`);
  reportError('Startup', error);
  await flushReports(LAST_WORDS_LOAD_MS);
  // Not exitCode: open connections would hold it for 10 s
  process.exit(1);
}
