import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';

// Standardized Arabic error envelope fixed by contracts/rest-api.md:
// { error: { code, messageAr, details } } — every API failure, whatever its
// origin, is normalized to this shape here.
export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'BUSINESS_RULE_VIOLATION'
  | 'RATE_LIMITED'
  | 'PASSWORD_CHANGE_REQUIRED'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly messageAr: string;
  readonly details: unknown[];

  constructor(status: number, code: ApiErrorCode, messageAr: string, details: unknown[] = []) {
    super(messageAr);
    this.status = status;
    this.code = code;
    this.messageAr = messageAr;
    this.details = details;
  }
}

export function notFoundError(messageAr = 'العنصر المطلوب غير موجود'): AppError {
  return new AppError(404, 'NOT_FOUND', messageAr);
}

export function unauthorizedError(messageAr = 'انتهت الجلسة أو بيانات الدخول غير صالحة'): AppError {
  return new AppError(401, 'UNAUTHORIZED', messageAr);
}

export function forbiddenError(messageAr = 'ليس لديك صلاحية لتنفيذ هذا الإجراء'): AppError {
  return new AppError(403, 'FORBIDDEN', messageAr);
}

interface ErrorEnvelope {
  error: { code: ApiErrorCode; messageAr: string; details: unknown[] };
}

function sendEnvelope(res: Response, status: number, body: ErrorEnvelope): void {
  res.status(status).json(body);
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    sendEnvelope(res, err.status, {
      error: { code: err.code, messageAr: err.messageAr, details: err.details },
    });
    return;
  }
  if (err instanceof ZodError) {
    sendEnvelope(res, 422, {
      error: {
        code: 'VALIDATION_ERROR',
        messageAr: 'بيانات الطلب غير مكتملة أو غير صحيحة',
        details: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
    return;
  }
  console.error('Unhandled server error:', err);
  sendEnvelope(res, 500, {
    error: { code: 'INTERNAL_ERROR', messageAr: 'حدث خطأ غير متوقع في الخادم', details: [] },
  });
}

export function apiNotFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(notFoundError('المسار المطلوب غير موجود'));
}
