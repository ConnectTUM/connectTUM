/**
 * Verifies how client code classifies structured API errors, transport
 * failures, timeouts and retry delays using constructed Angular and RxJS
 * errors.
 */
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { TimeoutError } from 'rxjs';
import { describe, expect, it } from 'vitest';

import {
  API_ERROR_CODES,
  getApiErrorCode,
  getRetryAfterSeconds,
  isApiErrorCode,
  isApiErrorResponse,
  isNetworkError,
  isTimeoutError,
  isValidationError,
} from './api-error';

describe('API error utilities', () => {
  describe('isApiErrorCode', () => {
    it.each(API_ERROR_CODES)('recognizes %s', (code) => {
      expect(isApiErrorCode(code)).toBe(true);
    });

    it.each([
      'UNKNOWN_ERROR',
      'invalid_credentials',
      '',
      null,
      undefined,
      401,
      true,
      {},
      [],
    ])('rejects an unrecognized value: %j', (value) => {
      expect(isApiErrorCode(value)).toBe(false);
    });
  });

  describe('isApiErrorResponse', () => {
    it('recognizes a valid structured API error', () => {
      expect(
        isApiErrorResponse({
          code: 'INVALID_CREDENTIALS',
          detail: 'Invalid email or password',
        })
      ).toBe(true);
    });

    it('accepts additional response properties', () => {
      expect(
        isApiErrorResponse({
          code: 'INVALID_CREDENTIALS',
          detail: 'Invalid email or password',
          extra: true,
        })
      ).toBe(true);
    });

    it.each([
      null,
      undefined,
      '',
      'Internal Server Error',
      500,
      [],
      {},
      { detail: 'Not found' },
      { code: 'INVALID_CREDENTIALS' },
      { code: 'UNKNOWN_ERROR', detail: 'Unknown error' },
      { code: 'INVALID_CREDENTIALS', detail: null },
      { code: 'INVALID_CREDENTIALS', detail: 401 },
      { code: 'INVALID_CREDENTIALS', detail: [] },
      {
        detail: [
          {
            type: 'missing',
            loc: ['body', 'email'],
            msg: 'Field required',
          },
        ],
      },
    ])('rejects a malformed response: %j', (value) => {
      expect(isApiErrorResponse(value)).toBe(false);
    });
  });

  describe('getApiErrorCode', () => {
    it.each(API_ERROR_CODES)('extracts %s', (code) => {
      const error = new HttpErrorResponse({
        status: 400,
        error: {
          code,
          detail: 'API error',
        },
      });

      expect(getApiErrorCode(error)).toBe(code);
    });

    it.each([
      null,
      undefined,
      {},
      'Internal Server Error',
      { detail: 'Not found' },
      { code: 'UNKNOWN_ERROR', detail: 'Unknown error' },
      { code: 'INVALID_CREDENTIALS' },
      { detail: [] },
    ])('returns null for an unrecognized response: %j', (body) => {
      const error = new HttpErrorResponse({
        status: 500,
        error: body,
      });

      expect(getApiErrorCode(error)).toBeNull();
    });

    it('returns null for non-HTTP errors', () => {
      expect(getApiErrorCode(new Error('Unexpected error'))).toBeNull();
      expect(getApiErrorCode(null)).toBeNull();
      expect(getApiErrorCode(undefined)).toBeNull();
    });

    it('does not interpret a plain object as an HTTP error', () => {
      expect(
        getApiErrorCode({
          status: 401,
          error: {
            code: 'INVALID_CREDENTIALS',
            detail: 'Invalid email or password',
          },
        })
      ).toBeNull();
    });
  });

  describe('isNetworkError', () => {
    it('recognizes an HTTP transport failure', () => {
      const error = new HttpErrorResponse({
        status: 0,
        error: new ProgressEvent('error'),
      });

      expect(isNetworkError(error)).toBe(true);
    });

    it.each([400, 401, 403, 422, 429, 500, 502, 503])(
      'does not classify HTTP %i as a network error',
      (status) => {
        expect(
          isNetworkError(new HttpErrorResponse({ status }))
        ).toBe(false);
      }
    );

    it('rejects non-HTTP errors', () => {
      expect(isNetworkError(new Error('Unexpected error'))).toBe(false);
      expect(isNetworkError(null)).toBe(false);
      expect(isNetworkError(undefined)).toBe(false);
    });
  });

  // Transport-shaped failures and HTTP error responses are constructed separately so retry policy
  // can distinguish client timeouts from server status codes.
  describe('isTimeoutError', () => {
    it('recognizes an RxJS timeout', () => {
      expect(isTimeoutError(new TimeoutError())).toBe(true);
    });

    it('recognizes an HTTP timeout with a TimeoutError name', () => {
      const error = new HttpErrorResponse({
        status: 0,
        error: new DOMException('Request timed out', 'TimeoutError'),
      });

      expect(isTimeoutError(error)).toBe(true);
    });

    it('recognizes an HTTP timeout progress event', () => {
      const error = new HttpErrorResponse({
        status: 0,
        error: new ProgressEvent('timeout'),
      });

      expect(isTimeoutError(error)).toBe(true);
    });

    it('does not classify an ordinary transport failure as a timeout', () => {
      const error = new HttpErrorResponse({
        status: 0,
        error: new ProgressEvent('error'),
      });

      expect(isTimeoutError(error)).toBe(false);
    });

    it('does not classify HTTP 408 as a client-side timeout', () => {
      const error = new HttpErrorResponse({
        status: 408,
      });

      expect(isTimeoutError(error)).toBe(false);
    });

    it('does not classify HTTP 504 as a client-side timeout', () => {
      const error = new HttpErrorResponse({
        status: 504,
      });

      expect(isTimeoutError(error)).toBe(false);
    });

    it('does not classify an HTTP response body as a transport timeout', () => {
      const error = new HttpErrorResponse({
        status: 500,
        error: {
          name: 'TimeoutError',
          type: 'timeout',
        },
      });

      expect(isTimeoutError(error)).toBe(false);
    });

    it('rejects unrelated errors', () => {
      expect(isTimeoutError(new Error('Unexpected error'))).toBe(false);
      expect(isTimeoutError(null)).toBe(false);
      expect(isTimeoutError(undefined)).toBe(false);
    });
  });

  describe('isValidationError', () => {
    it('recognizes HTTP 422', () => {
      const error = new HttpErrorResponse({
        status: 422,
        error: {
          detail: [
            {
              type: 'missing',
              loc: ['body', 'email'],
              msg: 'Field required',
            },
          ],
        },
      });

      expect(isValidationError(error)).toBe(true);
    });

    it.each([0, 400, 401, 403, 404, 429, 500, 503])(
      'does not classify HTTP %i as a validation error',
      (status) => {
        expect(
          isValidationError(new HttpErrorResponse({ status }))
        ).toBe(false);
      }
    );

    it('rejects non-HTTP errors', () => {
      expect(isValidationError(new Error('Unexpected error'))).toBe(false);
      expect(isValidationError(null)).toBe(false);
    });
  });

  // The numeric header cases define which delays can safely feed cooldown calculations.
  describe('getRetryAfterSeconds', () => {
    it.each([
      ['0', 0],
      ['1', 1],
      ['30', 30],
      ['120', 120],
      [' 60 ', 60],
      ['0030', 30],
      ['9007199254740991', Number.MAX_SAFE_INTEGER],
    ])('parses %s as %i seconds', (value, expected) => {
      const error = new HttpErrorResponse({
        status: 429,
        headers: new HttpHeaders({
          'Retry-After': value,
        }),
      });

      expect(getRetryAfterSeconds(error)).toBe(expected);
    });

    it.each([
      '',
      ' ',
      '-1',
      '+30',
      '1.5',
      '1e3',
      'NaN',
      'Infinity',
      'thirty',
      '30 seconds',
      '30, 60',
      '٣٠',
      '9007199254740992',
      'Wed, 21 Oct 2026 07:28:00 GMT',
    ])('rejects an invalid Retry-After value: %j', (value) => {
      const error = new HttpErrorResponse({
        status: 429,
        headers: new HttpHeaders({
          'Retry-After': value,
        }),
      });

      expect(getRetryAfterSeconds(error)).toBeNull();
    });

    it('returns null when the header is absent', () => {
      const error = new HttpErrorResponse({
        status: 429,
      });

      expect(getRetryAfterSeconds(error)).toBeNull();
    });

    it('rejects multiple Retry-After header values', () => {
      const error = new HttpErrorResponse({
        status: 429,
        headers: new HttpHeaders({
          'Retry-After': ['30', '60'],
        }),
      });

      expect(getRetryAfterSeconds(error)).toBeNull();
    });

    it('supports case-insensitive header names', () => {
      const error = new HttpErrorResponse({
        status: 429,
        headers: new HttpHeaders({
          'retry-after': '30',
        }),
      });

      expect(getRetryAfterSeconds(error)).toBe(30);
    });

    it('rejects non-HTTP errors', () => {
      expect(getRetryAfterSeconds(new Error('Unexpected error'))).toBeNull();
      expect(getRetryAfterSeconds(null)).toBeNull();
      expect(getRetryAfterSeconds(undefined)).toBeNull();
    });
  });
});
