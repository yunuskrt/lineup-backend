import { ApiException } from '@/common/api-exception.js';
import { within } from '@/common/within.js';
import {
  describeError,
  type ErrorReport,
  ReportLimiter,
  reportKey,
  type ReportSource,
} from '@/observability/error-report.js';

export type ReportSink = {
  send(report: ErrorReport): void;
  flush(ms: number): Promise<unknown>;
};
type LoadSink = () => Promise<ReportSink>;

export const REPORT_FLUSH_MS = 2_000;
// A dying process may wait longer than a shutdown
export const LAST_WORDS_LOAD_MS = 10_000;
const MAX_WAITING = 20;

// No loader without a SENTRY_DSN: nothing is kept
let loader: LoadSink | null = null;
let loading: Promise<void> | null = null;
let sink: ReportSink | null = null;
let waiting: ErrorReport[] = [];
let limiter = new ReportLimiter();

export function setReportLoader(next: LoadSink | null): void {
  loader = next;
  loading = null;
  sink = null;
  waiting = [];
  limiter = new ReportLimiter();
}

function send(report: ErrorReport): void {
  try {
    sink?.send(report);
  } catch {
    // Reporting must never break what it reports on
  }
}

async function load(from: LoadSink): Promise<void> {
  try {
    sink = await from();
  } catch {
    // It has logged why; stop holding reports
    loader = null;
  }
  const held = waiting;
  waiting = [];
  held.forEach(send);
}

// Takes seconds on a small server, so not at startup
export function loadReports(): Promise<void> {
  if (!loader) return Promise.resolve();
  loading ??= load(loader);
  return loading;
}

function deliver(report: ErrorReport): void {
  if (!loader || !limiter.allow(reportKey(report), Date.now())) return;
  if (sink) send(report);
  else if (waiting.length < MAX_WAITING) waiting.push(report);
}

export function reportError(
  where: ReportSource,
  error: unknown,
  extras?: { code?: string; on?: string },
): void {
  // Ours are answers to a player, not failures
  if (error instanceof ApiException && where !== 'Crash') return;
  try {
    deliver(describeError(where, error, extras));
  } catch {
    // An error that can't be read; the log has the line
  }
}

// A failure with no error thrown: `kind` is a constant
export function reportProblem(
  where: ReportSource,
  kind: string,
  on?: string,
): void {
  deliver({ where, type: kind, code: null, on: on ?? null, frames: [] });
}

// Before the process ends
export async function flushReports(loadMs = REPORT_FLUSH_MS): Promise<void> {
  try {
    if (waiting.length > 0) await within(loadReports(), loadMs);
    if (sink) await within(sink.flush(REPORT_FLUSH_MS), REPORT_FLUSH_MS);
  } catch {
    // Lost with the process; the log has the line
  }
}
