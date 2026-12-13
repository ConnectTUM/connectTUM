import { HttpErrorResponse } from '@angular/common/http';
import { TimeoutError } from 'rxjs';

export const API_ERROR_CODES = [
  'REGISTRATION_FAILED',
  'VERIFICATION_RESEND_FAILED',
  'INVALID_VERIFICATION_CODE',

  'INVALID_CREDENTIALS',
  'MISSING_ACCESS_TOKEN',
  'INVALID_ACCESS_TOKEN',
  'MISSING_REFRESH_TOKEN',
  'INVALID_REFRESH_TOKEN',

  'ACCOUNT_VERIFICATION_REQUIRED',
  'ACCOUNT_BANNED',
  'ACCOUNT_SUSPENDED',

  'PROFILE_COMPLETION_REQUIRED',
  'REQUIRED_PROFILE_FIELDS_CANNOT_BE_CLEARED',

  'UNTRUSTED_ORIGIN',

  'AUTH_RATE_LIMITED',
  'DATABASE_ERROR',
  'INVALID_AUTH_SERVICE_RESPONSE',
  'AUTH_SERVICE_UNAVAILABLE',
  'DATABASE_UNAVAILABLE',
] as const;

export type ApiErrorCode = typeof API_ERROR_CODES[number];

export interface ApiErrorResponse {
  code: ApiErrorCode;
  detail: string;
}

const knownErrorCodes: ReadonlySet<string> = new Set(API_ERROR_CODES);

export function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === 'string' && knownErrorCodes.has(value);
}

export function isApiErrorResponse(value: unknown): value is ApiErrorResponse {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  const body = value as Record<string, unknown>;

  return (
    isApiErrorCode(body['code']) &&
    typeof body['detail'] === 'string'
  );
}

export function getApiErrorCode(error: unknown): ApiErrorCode | null {
  if (!(error instanceof HttpErrorResponse)) {
    return null;
  }

  return isApiErrorResponse(error.error)
    ? error.error.code
    : null;
}

export function isNetworkError(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 0;
}

export function isTimeoutError(error: unknown): boolean {
  if (error instanceof TimeoutError) {
    return true;
  }

  return (
    error instanceof HttpErrorResponse &&
    error.status === 0 &&
    (
      error.error?.name === 'TimeoutError' ||
      error.error?.type === 'timeout'
    )
  );
}

export function isValidationError(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 422;
}

export function getRetryAfterSeconds(error: unknown): number | null {
  if (!(error instanceof HttpErrorResponse)) {
    return null;
  }

  const values = error.headers.getAll('Retry-After');

  if (values === null || values.length !== 1) {
    return null;
  }

  const value = values[0].trim();

  if (!/^[0-9]+$/.test(value)) {
    return null;
  }

  const seconds = Number(value);

  return Number.isSafeInteger(seconds) ? seconds : null;
}
