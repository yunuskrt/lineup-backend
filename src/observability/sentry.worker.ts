import { parentPort, workerData } from 'node:worker_threads';
import * as sentry from '@sentry/node';
import type { ErrorReport } from '@/observability/error-report.js';
import { onlyAllowed, toEvent } from '@/observability/sentry-event.js';

export type SentrySettings = {
  dsn: string;
  environment: string;
  release: string | undefined;
};
export type ToWorker = { report: ErrorReport } | { flushMs: number };
export type FromWorker = 'ready' | 'flushed';

const tell = (message: FromWorker) => parentPort?.postMessage(message);

sentry.initWithoutDefaultIntegrations({
  ...(workerData as SentrySettings),
  beforeSend: onlyAllowed,
  includeServerName: false,
  sendClientReports: false,
  // Else it rewrites modules as they load
  enableRuntimeChannelInjection: false,
});

parentPort?.on('message', (message: ToWorker) => {
  if ('report' in message) {
    sentry.captureEvent(toEvent(message.report));
    return;
  }
  void sentry.flush(message.flushMs).then(() => tell('flushed'));
});
tell('ready');
