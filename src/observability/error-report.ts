export type ReportSource =
  | 'AccountCleanup'
  | 'Auth'
  | 'CatalogWarmup'
  | 'ContractResponse'
  | 'Crash'
  | 'DuelEvents'
  | 'DuelNotifier'
  | 'DuelPersistence'
  | 'DuelStart'
  | 'Envelope'
  | 'Mail'
  | 'PlayerDirectory'
  | 'Socket'
  | 'SoloPersistence'
  | 'SoloSweep'
  | 'Startup';

export type Frame = { file: string; fn: string; line: number };

// Every field is safe to send: never the error's text
export type ErrorReport = {
  where: ReportSource;
  type: string;
  code: string | null;
  // A route pattern or an event name, never a value
  on: string | null;
  frames: Frame[];
};

type Extras = { code?: string; on?: string };

const NAME = /^[A-Za-z_$][\w$]{0,60}$/;
const CODE = /^[A-Z][A-Z0-9_]{1,60}$/;
// `at fn (file:1:2)` or `at file:1:2`
const FRAME =
  /^\s+at (?:(?:async |new )?([\w$.<>#]{1,80})(?: \[as [\w$.<>#]+\])? \()?((?:file:\/\/|node:|\/)[^\s():]+):(\d+):\d+\)?$/;
const MAX_FRAMES = 30;

function typeOf(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const name = error.name === 'Error' ? error.constructor.name : error.name;
  return NAME.test(name) ? name : 'Error';
}

// `P2024`, `ECONNREFUSED`: a constant, never input
function codeOf(error: unknown, given?: string): string | null {
  const code =
    given ?? (error instanceof Error && 'code' in error ? error.code : null);
  return typeof code === 'string' && CODE.test(code) ? code : null;
}

function relative(file: string): string {
  const path = file.replace(/^file:\/\//, '');
  const root = `${process.cwd()}/`;
  if (path.startsWith(root)) return path.slice(root.length);
  // A home folder can hold someone's name
  return path.replace(/^.*?\/(?=(?:node_modules|dist)\/)/, '');
}

function framesOf(error: unknown): Frame[] {
  if (!(error instanceof Error) || typeof error.stack !== 'string') return [];
  // The text comes first and may look like a frame
  const at = error.message ? error.stack.indexOf(error.message) : -1;
  const trace =
    at < 0 ? error.stack : error.stack.slice(at + error.message.length);
  return trace
    .split('\n')
    .map((line) => FRAME.exec(line))
    .filter((match) => match !== null)
    .slice(0, MAX_FRAMES)
    .map(([, fn, file, line]) => ({
      file: relative(file),
      fn: fn ?? '?',
      line: Number(line),
    }));
}

export function describeError(
  where: ReportSource,
  error: unknown,
  { code, on }: Extras = {},
): ErrorReport {
  return {
    where,
    type: typeOf(error),
    code: codeOf(error, code),
    on: on ?? null,
    frames: framesOf(error),
  };
}

// `TypeError` or `PrismaClientKnownRequestError P2024`
export function errorLabel(error: unknown): string {
  return [typeOf(error), codeOf(error)].filter(Boolean).join(' ');
}

export function formatReport({ type, code, on, frames }: ErrorReport): string {
  const title = [type, code, on && `on ${on}`].filter(Boolean).join(' ');
  const trace = frames.map(
    ({ fn, file, line }) => `    at ${fn} (${file}:${line})`,
  );
  return [title, ...trace].join('\n');
}

export const isOwnFrame = ({ file }: Frame) =>
  !file.startsWith('node:') && !file.includes('node_modules/');

// One key per bug: same place in the code
export function reportKey(report: ErrorReport): string {
  const { where, type, code, on, frames } = report;
  const top = frames.find(isOwnFrame) ?? frames[0];
  const place = top ? `${top.file}:${top.line}` : on;
  return [where, type, code, place].join('|');
}

export const REPORT_EVERY_MS = 60 * 60_000;
const MAX_KEYS = 500;

// A failure retried each minute would use up the quota
export class ReportLimiter {
  private readonly sentAt = new Map<string, number>();

  allow(key: string, now: number): boolean {
    const last = this.sentAt.get(key);
    if (last !== undefined && now - last < REPORT_EVERY_MS) return false;
    // Re-inserted, so the first key is the oldest
    this.sentAt.delete(key);
    if (this.sentAt.size >= MAX_KEYS) {
      const oldest = this.sentAt.keys().next();
      if (!oldest.done) this.sentAt.delete(oldest.value);
    }
    this.sentAt.set(key, now);
    return true;
  }
}
