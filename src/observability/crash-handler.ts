import { Logger } from '@nestjs/common';
import { describeError, formatReport } from '@/observability/error-report.js';
import {
  flushReports,
  LAST_WORDS_LOAD_MS,
  reportError,
} from '@/observability/reporter.js';

// Node would print the error's text, then exit with 1
export function installCrashHandler(
  exit: (code: number) => void = (code) => process.exit(code),
): (error: unknown) => Promise<void> {
  const logger = new Logger('Crash');
  let isDying = false;

  const die = async (error: unknown): Promise<void> => {
    if (isDying) return;
    isDying = true;
    try {
      logger.fatal(formatReport(describeError('Crash', error)));
      reportError('Crash', error);
      await flushReports(LAST_WORDS_LOAD_MS);
    } finally {
      // Always: a server that crashed must not live on
      exit(1);
    }
  };
  process.on('uncaughtException', (error) => void die(error));
  process.on('unhandledRejection', (reason) => void die(reason));
  return die;
}
