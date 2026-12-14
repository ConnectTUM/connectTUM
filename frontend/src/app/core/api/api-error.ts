import { HttpErrorResponse } from '@angular/common/http';
import { TimeoutError } from 'rxjs';

/**
 * Client vocabulary for the structured errors defined in `backend/app/core/errors.py`.
 * It includes authentication and account failures as well as application and
 * infrastructure failures. Callers combine the code and HTTP status where
 * both matter to the decision.
 */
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

/** Recognized machine-readable code from a structured API error body. */
export type ApiErrorCode = typeof API_ERROR_CODES[number];

/**
 * Shared top-level error envelope with a recognized code and a string detail.
 * Other HTTP error bodies can contain a field validation list, a nested
 * conflict detail, a plain detail string or plain text.
 */
export interface ApiErrorResponse {
  code: ApiErrorCode;
  detail: string;
}

const knownErrorCodes: ReadonlySet<string> = new Set(API_ERROR_CODES);

/** Narrows an unknown value to a case-sensitive member of the client vocabulary. */
export function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === 'string' && knownErrorCodes.has(value);
}

/** Validates the shared error envelope at runtime and accepts additional fields. */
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

/**
 * Extracts a recognized top-level code from an Angular HTTP failure. Client
 * session errors and successful-body validation failures can reach the same
 * observable error channel as ordinary Error instances.
 *
 * @returns The code, or null for a non-HTTP error, an unknown code or another
 * error body shape. Callers may still use the HTTP status or endpoint-specific
 * details.
 */
export function getApiErrorCode(error: unknown): ApiErrorCode | null {
  if (!(error instanceof HttpErrorResponse)) {
    return null;
  }

  return isApiErrorResponse(error.error)
    ? error.error.code
    : null;
}

/** Identifies Angular status-zero transport failures, including HTTP client timeouts. */
export function isNetworkError(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 0;
}

/**
 * Identifies an RxJS TimeoutError or an Angular status-zero error with a
 * timeout name or event type. HTTP 408 and 504 are server responses and
 * remain outside this client-side classification.
 */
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

/** Identifies HTTP 422 request validation failures by status alone. */
export function isValidationError(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 422;
}

/**
 * Parses one `Retry-After` header containing a nonnegative safe integer in
 * seconds, allowing surrounding whitespace. The caller decides when to use
 * the delay based on the operation and status.
 *
 * @returns The delay in seconds, or null for a rejected or missing header,
 * including HTTP dates and multiple values.
 */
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
