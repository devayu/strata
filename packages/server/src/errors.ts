import { ZodError } from 'zod';
import type { ApiErrorResponse } from '@strata/shared';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function toErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  if (typeof err === 'string') {
    return err;
  }
  return 'An unexpected error occurred';
}

export function normalizeError(err: unknown): {
  status: number;
  body: ApiErrorResponse;
} {
  if (err instanceof ApiError) {
    return {
      status: err.status,
      body: {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
      },
    };
  }

  if (err instanceof ZodError) {
    const firstIssue = err.issues[0];
    const message = firstIssue
      ? `${firstIssue.path.join('.') || 'request'}: ${firstIssue.message}`
      : 'Validation failed';
    return {
      status: 400,
      body: {
        error: {
          code: 'VALIDATION_ERROR',
          message,
          details: err.flatten(),
        },
      },
    };
  }

  // Extract structured details from PostgreSQL or MongoDB driver errors if present
  if (err && typeof err === 'object') {
    const record = err as Record<string, unknown>;
    const pgCode = typeof record.code === 'string' ? record.code : undefined;
    const message = toErrorMessage(err);

    if (pgCode && /^[0-9A-Z]{5}$/.test(pgCode)) {
      const details: Record<string, unknown> = { pgCode };
      if (record.detail) details.detail = record.detail;
      if (record.hint) details.hint = record.hint;
      if (record.position) details.position = record.position;
      if (record.constraint) details.constraint = record.constraint;
      if (record.table) details.table = record.table;
      if (record.column) details.column = record.column;

      const isClientError =
        pgCode.startsWith('22') || // data exception
        pgCode.startsWith('23') || // integrity constraint violation
        pgCode.startsWith('42'); // syntax error or access rule violation

      return {
        status: isClientError ? 400 : 500,
        body: {
          error: {
            code: `PG_${pgCode}`,
            message,
            details,
          },
        },
      };
    }

    if (record.name === 'MongoServerError' || record.name === 'MongoParseError') {
      return {
        status: 400,
        body: {
          error: {
            code: typeof record.codeName === 'string' ? `MONGO_${record.codeName}` : 'MONGO_ERROR',
            message,
            ...(record.code !== undefined ? { details: { mongoCode: record.code } } : {}),
          },
        },
      };
    }
  }

  return {
    status: 500,
    body: {
      error: {
        code: 'INTERNAL_ERROR',
        message: toErrorMessage(err),
      },
    },
  };
}
