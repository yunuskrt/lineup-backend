import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { Logger } from '@nestjs/common';
import type { Env } from '@/config/env.schema.js';
import { errorLabel } from '@/observability/error-report.js';
import { type ReportSink, setReportLoader } from '@/observability/reporter.js';
import type {
  SentrySettings,
  ToWorker,
} from '@/observability/sentry.worker.js';

export function environmentOf(
  env: Pick<Env, 'NODE_ENV' | 'IS_STAGING'>,
): string {
  if (env.NODE_ENV !== 'production') return 'development';
  return env.IS_STAGING ? 'staging' : 'production';
}

const WORKER = new URL('./sentry.worker.js', import.meta.url);

// Loading Sentry freezes a small server for 5 s: not here
async function startWorker(settings: SentrySettings): Promise<ReportSink> {
  // An empty env: it needs none of our secrets
  const worker = new Worker(WORKER, { workerData: settings, env: {} });
  let isUp = true;
  worker.on('error', (error) => {
    isUp = false;
    new Logger('Sentry').error(`Sentry is off (${errorLabel(error)})`);
  });
  // Never keeps the process alive on its own
  worker.unref();
  const post = (message: ToWorker) => worker.postMessage(message);

  // The first message: ready
  await once(worker, 'message');
  return {
    send: (report) => post({ report }),
    flush: async (flushMs) => {
      if (!isUp) return;
      const flushed = once(worker, 'message');
      post({ flushMs });
      await flushed;
    },
  };
}

// Started later, by loadReports, or before a crash
export function prepareSentry(env: Env): void {
  const { SENTRY_DSN: dsn, RENDER_GIT_COMMIT: release } = env;
  if (!dsn) return;
  const settings = { dsn, environment: environmentOf(env), release };
  setReportLoader(() => startWorker(settings));
}
