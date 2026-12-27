import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  ApiException,
  SERVER_ERROR_MESSAGE,
  type ServerErrorCode,
} from '@/common/api-exception.js';
import { apiErrorSchema, type ApiError } from '@/contract/envelope.js';
import { describeError, formatReport } from '@/observability/error-report.js';
import { reportError, reportProblem } from '@/observability/reporter.js';
import { routeOf } from '@/observability/request-log.js';

type Failure = { status: number; error: ApiError };

const SERVER_ERROR: Failure = {
  status: HttpStatus.INTERNAL_SERVER_ERROR,
  error: {
    code: 'server_error',
    message: SERVER_ERROR_MESSAGE,
    retryAfterMs: null,
  },
};

// Framework-raised errors get a fixed, safe message
const FROM_HTTP_STATUS: Partial<
  Record<number, { code: ServerErrorCode; message: string }>
> = {
  [HttpStatus.BAD_REQUEST]: {
    code: 'invalid_input',
    message: 'The request was not valid.',
  },
  [HttpStatus.UNAUTHORIZED]: {
    code: 'unauthorized',
    message: 'Please sign in to continue.',
  },
  [HttpStatus.FORBIDDEN]: {
    code: 'forbidden',
    message: 'That is not allowed right now.',
  },
  [HttpStatus.NOT_FOUND]: { code: 'not_found', message: 'Not found.' },
};

// Other 4xx are client errors; 429 is B35's
function clientError(status: number) {
  const isClientError = status >= 400 && status < 500;
  if (!isClientError || status === HttpStatus.TOO_MANY_REQUESTS) return null;
  return FROM_HTTP_STATUS[HttpStatus.BAD_REQUEST] ?? null;
}

@Catch()
export class EnvelopeExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Envelope');

  catch(exception: unknown, host: ArgumentsHost): void {
    // Socket errors get their own envelope (B36)
    if (host.getType() !== 'http') throw exception;

    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const on = `${request.method} ${routeOf(request)}`;
    const { status, error } = this.toFailure(exception, on);
    const response = http.getResponse<Response>();
    // For the request line
    response.locals.errorCode = error.code;
    response.status(status).json({ success: false, error });
  }

  private toFailure(exception: unknown, on: string): Failure {
    if (exception instanceof ApiException) {
      const parsed = apiErrorSchema.safeParse(exception.error);
      if (parsed.success) {
        return { status: exception.status, error: parsed.data };
      }
      this.logger.error(
        `Malformed ApiException with code ${exception.error.code}`,
      );
      reportProblem('Envelope', 'MalformedApiException', on);
      return SERVER_ERROR;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const known = FROM_HTTP_STATUS[status] ?? clientError(status);
      if (known) return { status, error: { ...known, retryAfterMs: null } };
    }

    // Never its text: that can hold a guess or an email
    this.logger.error(
      formatReport(describeError('Envelope', exception, { on })),
    );
    reportError('Envelope', exception, { on });
    return SERVER_ERROR;
  }
}
