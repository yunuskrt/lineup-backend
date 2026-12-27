import {
  type ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ApiException } from '@/common/api-exception.js';
import { EnvelopeExceptionFilter } from '@/common/envelope-exception.filter.js';
import { dropSink, sent, useSink } from '@/observability/reporter.fixtures.js';

function httpHost() {
  const response = {
    locals: {} as Record<string, unknown>,
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };
  const request = {
    method: 'POST',
    originalUrl: '/solo/sessions/s-1/guesses?q=Zlatan',
    route: { path: '/solo/sessions/:sessionId/guesses' },
  };
  const host = {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
  return { host, response };
}

function respond(exception: unknown) {
  const { host, response } = httpHost();
  new EnvelopeExceptionFilter().catch(exception, host);
  const [[status]] = response.status.mock.calls;
  const [[body]] = response.json.mock.calls;
  return { status, body, locals: response.locals };
}

describe('EnvelopeExceptionFilter', () => {
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    logError.mockRestore();
  });

  it('sends an ApiException with its own status and extras', () => {
    const exception = new ApiException('rate_limited', 'Slow down.', {
      retryAfterMs: 1_500,
    });
    expect(respond(exception)).toMatchObject({
      status: 429,
      body: {
        success: false,
        error: {
          code: 'rate_limited',
          message: 'Slow down.',
          retryAfterMs: 1_500,
        },
      },
    });
  });

  it('sends a forbidden reason (R9)', () => {
    const exception = new ApiException('forbidden', 'That needs Pro.', {
      reason: 'pro_required',
    });
    expect(respond(exception)).toMatchObject({
      status: 403,
      body: {
        success: false,
        error: {
          code: 'forbidden',
          message: 'That needs Pro.',
          retryAfterMs: null,
          reason: 'pro_required',
        },
      },
    });
  });

  it('downgrades an ApiException that breaks the ApiError rules', () => {
    const { status, body } = respond(new ApiException('empty_pool', 'Empty.'));
    expect(status).toBe(500);
    expect(body.error.code).toBe('server_error');
  });

  it('downgrades a reason on a code other than forbidden', () => {
    const { status, body } = respond(
      new ApiException('not_found', 'Gone.', { reason: 'daily_cap' }),
    );
    expect(status).toBe(500);
    expect(body.error.code).toBe('server_error');
  });

  it('maps framework 404s to not_found with a fixed message', () => {
    const { status, body } = respond(
      new NotFoundException('Cannot GET /x?a=1'),
    );
    expect(status).toBe(404);
    expect(body.error).toEqual({
      code: 'not_found',
      message: 'Not found.',
      retryAfterMs: null,
    });
  });

  it.each([
    ['413', new PayloadTooLargeException(), 413],
    ['405', new HttpException('nope', HttpStatus.METHOD_NOT_ALLOWED), 405],
    ['415', new HttpException('nope', HttpStatus.UNSUPPORTED_MEDIA_TYPE), 415],
  ])(
    'keeps a %s as invalid_input without logging a stack',
    (_, exception, code) => {
      const { status, body } = respond(exception);
      expect(status).toBe(code);
      expect(body.error.code).toBe('invalid_input');
      expect(logError).not.toHaveBeenCalled();
    },
  );

  it('treats a bare 429 as server_error until B35 supplies retryAfterMs', () => {
    const { status, body } = respond(
      new HttpException('slow', HttpStatus.TOO_MANY_REQUESTS),
    );
    expect(status).toBe(500);
    expect(body.error.code).toBe('server_error');
  });

  it('hides an unknown error and logs it server-side only', () => {
    const { status, body } = respond(new Error('password=hunter2'));
    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain('hunter2');
    expect(logError).toHaveBeenCalledOnce();
  });

  it('logs and reports where it failed, never the text', async () => {
    const send = await useSink();
    respond(new TypeError('guess: Zlatan by fan@lineup.gg'));
    dropSink();

    const line = String(logError.mock.calls[0][0]);
    expect(line).toMatch(
      /^TypeError on POST \/solo\/sessions\/:sessionId\/guesses\n {4}at /,
    );
    expect(send).toHaveBeenCalledOnce();
    expect(line + JSON.stringify(send.mock.calls)).not.toMatch(/Zlatan|fan@/);
  });

  it('reports no answer meant for the player', async () => {
    const send = await useSink();
    respond(new ApiException('unauthorized', 'Wrong email or password.'));
    respond(new ApiException('rate_limited', 'Slow.', { retryAfterMs: 1 }));
    respond(new NotFoundException());
    respond(new PayloadTooLargeException());
    dropSink();
    expect(send).not.toHaveBeenCalled();
  });

  it('reports a refusal of ours that breaks the contract', async () => {
    const send = await useSink();
    // rate_limited needs a retryAfterMs
    const broken = new ApiException('rate_limited', 'Slow down.');
    expect(respond(broken).status).toBe(500);
    dropSink();
    expect(sent(send)).toEqual([
      'Envelope MalformedApiException POST /solo/sessions/:sessionId/guesses',
    ]);
  });

  it('leaves the error code for the request line', () => {
    expect(respond(new NotFoundException()).locals).toEqual({
      errorCode: 'not_found',
    });
  });

  it('never emits the client-only network code', () => {
    const codes = [
      new ApiException('not_found', 'x'),
      new NotFoundException(),
      new Error('x'),
      'thrown string',
    ].map((exception) => respond(exception).body.error.code);
    expect(codes).not.toContain('network');
  });

  it('rethrows outside HTTP so the socket layer can handle it', () => {
    const host = { getType: () => 'ws' } as unknown as ArgumentsHost;
    const exception = new Error('socket');
    expect(() => new EnvelopeExceptionFilter().catch(exception, host)).toThrow(
      exception,
    );
  });
});
