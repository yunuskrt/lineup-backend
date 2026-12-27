import type { Mock } from 'vitest';
import type { ErrorReport } from '@/observability/error-report.js';
import {
  loadReports,
  type ReportSink,
  setReportLoader,
} from '@/observability/reporter.js';

// A loaded sink that keeps what it's given
export async function useSink(sink: Partial<ReportSink> = {}) {
  const send = vi.fn();
  setReportLoader(() =>
    Promise.resolve({ send, flush: () => Promise.resolve(), ...sink }),
  );
  await loadReports();
  return send;
}

// `Socket TypeError queue:enter`, one line per report
export const sent = (send: Mock) =>
  send.mock.calls.map(([report]) => {
    const { where, type, code, on } = report as ErrorReport;
    return [where, type, code, on].filter(Boolean).join(' ');
  });

export const dropSink = () => setReportLoader(null);
