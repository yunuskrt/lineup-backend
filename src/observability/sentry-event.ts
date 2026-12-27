import type { ErrorEvent, Event } from '@sentry/node';
import {
  type ErrorReport,
  isOwnFrame,
  reportKey,
} from '@/observability/error-report.js';

export function toEvent(report: ErrorReport): Event {
  const { where, type, code, on, frames } = report;
  return {
    level: where === 'Crash' ? 'fatal' : 'error',
    fingerprint: [reportKey(report)],
    tags: { where, ...(code && { code }), ...(on && { on }) },
    exception: {
      values: [
        {
          type,
          value: [`Caught in ${where}`, code].filter(Boolean).join(', '),
          stacktrace: {
            // Sentry wants the oldest call first
            frames: frames.toReversed().map((frame) => ({
              filename: frame.file,
              function: frame.fn,
              lineno: frame.line,
              in_app: isOwnFrame(frame),
            })),
          },
        },
      ],
    },
  };
}

// Last step before sending: what the SDK added is dropped
export function onlyAllowed(event: ErrorEvent): ErrorEvent {
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    level: event.level,
    environment: event.environment,
    release: event.release,
    fingerprint: event.fingerprint,
    tags: event.tags,
    exception: event.exception,
    contexts: { runtime: { name: 'node', version: process.version } },
  };
}
