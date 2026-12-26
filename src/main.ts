import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '@/app.module.js';
import { CatalogWarmupService } from '@/catalog/catalog-warmup.service.js';
import { applyCors } from '@/config/cors.js';
import { loadEnv } from '@/config/load-env.js';
import { formatEnvIssues } from '@/config/parse-env.js';
import { applyTrustProxy } from '@/config/proxy.js';
import { setupDocs } from '@/docs/setup-docs.js';
import { LineupIoAdapter } from '@/duel/socket.adapter.js';

async function bootstrap() {
  const env = loadEnv();
  if (!env.success) {
    new Logger('Config').error(formatEnvIssues(env.error));
    process.exitCode = 1;
    return;
  }

  // AuthModule parses bodies, skipping /api/auth
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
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
  void app.get(CatalogWarmupService).run();
}

try {
  await bootstrap();
} catch (error) {
  // e.g. the database is unreachable at startup
  const reason = error instanceof Error ? error.message : String(error);
  new Logger('Bootstrap').error(`Startup failed: ${reason.trim()}`);
  process.exitCode = 1;
}
