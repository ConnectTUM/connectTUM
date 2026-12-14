/**
 * Exercises interactive session establishment through the real AuthService and
 * mocked HTTP transport. Checked behavior includes candidate validation,
 * current-user lookup, failure classification and operation ownership.
 */
import {
  HttpErrorResponse,
  provideHttpClient,
} from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { AUTH_MODE } from '../api/api-context';
import { AuthError } from './auth-error';
import {
  AuthResponse,
  CurrentUserResponse,
  LoginRequest,
  VerifyEmailRequest,
} from './auth.models';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let httpTesting: HttpTestingController;

  const baseUrl = '/api/v1/auth';
  const initialTime = Date.UTC(2026, 0, 1, 12, 0, 0);

  const loginPayload: LoginRequest = {
    email: 'student@tum.de',
    password: 'Password123',
  };

  const verifyEmailPayload: VerifyEmailRequest = {
    email: 'student@tum.de',
    code: '012345',
  };

  const authResponse: AuthResponse = {
    access_token: 'test-access-token',
    expires_in: 3600,
    token_type: 'bearer',
  };

  const studentUser: CurrentUserResponse = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    email: 'student@tum.de',
    role: 'student',
    status: 'active',
    suspended_until: null,
  };

  const adminUser: CurrentUserResponse = {
    ...studentUser,
    role: 'admin',
  };

  function expectNoAuthenticatedUser(): void {
    expect(service.isAuthenticated()).toBe(false);
    expect(service.currentUser()).toBeNull();
    expect(service.isAdmin()).toBe(false);
  }

  function expectAuthenticatedUser(
    user: CurrentUserResponse
  ): void {
    expect(service.state()).toEqual({
      status: 'authenticated',
      user,
    });

    expect(service.isAuthenticated()).toBe(true);
    expect(service.isInitializing()).toBe(false);
    expect(service.currentUser()).toEqual(user);
    expect(service.isAdmin()).toBe(user.role === 'admin');
  }

  function expectFailedState(
    status: 'unauthenticated' | 'unavailable'
  ): void {
    expect(service.state()).toEqual({ status });
    expect(service.isInitializing()).toBe(false);

    expectNoAuthenticatedUser();
  }

  // Establish a confirmed session by supplying the candidate token and then its current-user
  // record. Tests that need intermediate state flush the two requests separately.
  function completeLogin(
    user: CurrentUserResponse = studentUser
  ): void {
    service.login(loginPayload).subscribe();

    httpTesting.expectOne(`${baseUrl}/login`).flush(authResponse);
    httpTesting.expectOne(`${baseUrl}/me`).flush(user);
  }

  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(initialTime);

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });

    service = TestBed.inject(AuthService);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    try {
      httpTesting.verify();
    } finally {
      vi.restoreAllMocks();
    }
  });

  describe('initial state', () => {
    it('creates the service', () => {
      expect(service).toBeTruthy();
    });

    it('starts in the initializing state', () => {
      expect(service.state()).toEqual({
        status: 'initializing',
      });

      expect(service.isInitializing()).toBe(true);

      expectNoAuthenticatedUser();
    });

    it('does not send an HTTP request when instantiated', () => {
      httpTesting.expectNone(() => true);
    });

    it('exposes a readonly authentication signal', () => {
      expect('set' in service.state).toBe(false);
      expect('update' in service.state).toBe(false);
    });
  });

  describe('login', () => {
    it('establishes an authenticated student session', () => {
      const next = vi.fn();
      const error = vi.fn();
      const complete = vi.fn();

      service.login(loginPayload).subscribe({
        next,
        error,
        complete,
      });

      const loginRequest = httpTesting.expectOne(
        `${baseUrl}/login`
      );

      expect(loginRequest.request.method).toBe('POST');
      expect(loginRequest.request.body).toEqual(loginPayload);
      expect(loginRequest.request.context.get(AUTH_MODE)).toBe(
        'none'
      );

      loginRequest.flush(authResponse);

      const currentUserRequest = httpTesting.expectOne(
        `${baseUrl}/me`
      );

      expect(currentUserRequest.request.method).toBe('GET');
      expect(
        currentUserRequest.request.headers.get('Authorization')
      ).toBe(`Bearer ${authResponse.access_token}`);

      expect(
        currentUserRequest.request.context.get(AUTH_MODE)
      ).toBe('session');

      currentUserRequest.flush(studentUser);

      expectAuthenticatedUser(studentUser);

      expect(next).toHaveBeenCalledExactlyOnceWith(studentUser);
      expect(error).not.toHaveBeenCalled();
      expect(complete).toHaveBeenCalledTimes(1);
    });

    it('establishes an authenticated administrator session', () => {
      completeLogin(adminUser);

      expectAuthenticatedUser(adminUser);
      expect(service.isAdmin()).toBe(true);
    });

    it('does not authenticate before receiving the login response', () => {
      service.login(loginPayload).subscribe();

      const loginRequest = httpTesting.expectOne(
        `${baseUrl}/login`
      );

      expectNoAuthenticatedUser();

      httpTesting.expectNone(`${baseUrl}/me`);

      loginRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);
    });

    it('does not authenticate before retrieving the current user', () => {
      const next = vi.fn();

      service.login(loginPayload).subscribe({ next });

      httpTesting.expectOne(`${baseUrl}/login`).flush(authResponse);

      const currentUserRequest = httpTesting.expectOne(
        `${baseUrl}/me`
      );

      expectNoAuthenticatedUser();
      expect(next).not.toHaveBeenCalled();

      currentUserRequest.flush(studentUser);

      expectAuthenticatedUser(studentUser);
      expect(next).toHaveBeenCalledExactlyOnceWith(studentUser);
    });

    it('establishes the session before notifying the subscriber', () => {
      const next = vi.fn((user: CurrentUserResponse) => {
        expectAuthenticatedUser(user);
      });

      service.login(loginPayload).subscribe({ next });

      httpTesting.expectOne(`${baseUrl}/login`).flush(authResponse);
      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expect(next).toHaveBeenCalledExactlyOnceWith(studentUser);
    });
  });

  describe('email verification', () => {
    it('establishes a session after successful email verification', () => {
      const next = vi.fn();
      const error = vi.fn();
      const complete = vi.fn();

      service.verifyEmail(verifyEmailPayload).subscribe({
        next,
        error,
        complete,
      });

      const verificationRequest = httpTesting.expectOne(
        `${baseUrl}/verify-email`
      );

      expect(verificationRequest.request.method).toBe('POST');
      expect(verificationRequest.request.body).toEqual(
        verifyEmailPayload
      );

      expect(
        verificationRequest.request.context.get(AUTH_MODE)
      ).toBe('none');

      verificationRequest.flush(authResponse);

      const currentUserRequest = httpTesting.expectOne(
        `${baseUrl}/me`
      );

      expect(
        currentUserRequest.request.headers.get('Authorization')
      ).toBe(`Bearer ${authResponse.access_token}`);

      expectNoAuthenticatedUser();

      currentUserRequest.flush(studentUser);

      expectAuthenticatedUser(studentUser);

      expect(next).toHaveBeenCalledExactlyOnceWith(studentUser);
      expect(error).not.toHaveBeenCalled();
      expect(complete).toHaveBeenCalledTimes(1);
    });

    it('rejects an invalid verification code', () => {
      const next = vi.fn();
      const error = vi.fn();

      const errorBody = {
        code: 'INVALID_VERIFICATION_CODE',
        detail: 'Invalid or expired verification code',
      };

      service.verifyEmail(verifyEmailPayload).subscribe({
        next,
        error,
      });

      httpTesting.expectOne(`${baseUrl}/verify-email`).flush(
        errorBody,
        {
          status: 400,
          statusText: 'Bad Request',
        }
      );

      expectFailedState('unauthenticated');

      expect(next).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 400,
          error: errorBody,
        })
      );

      httpTesting.expectNone(`${baseUrl}/me`);
    });

    it('rejects malformed authentication data after verification', () => {
      const error = vi.fn();

      service.verifyEmail(verifyEmailPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/verify-email`).flush({
        access_token: '',
        expires_in: 3600,
        token_type: 'bearer',
      });

      expectFailedState('unavailable');

      expect(error).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'AuthError',
          code: 'INVALID_AUTH_RESPONSE',
        })
      );

      httpTesting.expectNone(`${baseUrl}/me`);
    });
  });

  describe('authentication response validation', () => {
    it.each([
      {
        description: 'null response',
        response: null,
      },
      {
        description: 'empty response',
        response: {},
      },
      {
        description: 'missing access token',
        response: {
          expires_in: 3600,
          token_type: 'bearer',
        },
      },
      {
        description: 'empty access token',
        response: {
          ...authResponse,
          access_token: '',
        },
      },
      {
        description: 'access token containing whitespace',
        response: {
          ...authResponse,
          access_token: 'invalid token',
        },
      },
      {
        description: 'invalid expiration',
        response: {
          ...authResponse,
          expires_in: 0,
        },
      },
      {
        description: 'unsupported token type',
        response: {
          ...authResponse,
          token_type: 'basic',
        },
      },
    ])('rejects $description', ({ response }) => {
      const next = vi.fn();
      const error = vi.fn();

      service.login(loginPayload).subscribe({
        next,
        error,
      });

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        response,
        {
          status: 200,
          statusText: 'OK',
        }
      );

      expectFailedState('unavailable');

      expect(next).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(1);
      expect(error.mock.calls[0][0]).toBeInstanceOf(AuthError);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'INVALID_AUTH_RESPONSE',
        })
      );

      httpTesting.expectNone(`${baseUrl}/me`);
    });
  });

  describe('current-user response validation', () => {
    it.each([
      {
        description: 'null response',
        response: null,
      },
      {
        description: 'empty response',
        response: {},
      },
      {
        description: 'missing user ID',
        response: {
          email: studentUser.email,
          role: studentUser.role,
          status: studentUser.status,
          suspended_until: null,
        },
      },
      {
        description: 'invalid user role',
        response: {
          ...studentUser,
          role: 'superadmin',
        },
      },
      {
        description: 'invalid account status',
        response: {
          ...studentUser,
          status: 'unknown',
        },
      },
      {
        description: 'invalid suspension timestamp',
        response: {
          ...studentUser,
          suspended_until: 'invalid-date',
        },
      },
    ])('rejects $description', ({ response }) => {
      const next = vi.fn();
      const error = vi.fn();

      service.login(loginPayload).subscribe({
        next,
        error,
      });

      httpTesting.expectOne(`${baseUrl}/login`).flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(
        response,
        {
          status: 200,
          statusText: 'OK',
        }
      );

      expectFailedState('unavailable');

      expect(next).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(1);
      expect(error.mock.calls[0][0]).toBeInstanceOf(AuthError);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'INVALID_CURRENT_USER_RESPONSE',
        })
      );
    });

    it.each([
      'suspended',
      'banned',
    ] as const)(
      'rejects a structurally valid %s account',
      (status) => {
        const next = vi.fn();
        const error = vi.fn();

        service.login(loginPayload).subscribe({
          next,
          error,
        });

        httpTesting.expectOne(`${baseUrl}/login`).flush(
          authResponse
        );

        httpTesting.expectOne(`${baseUrl}/me`).flush({
          ...studentUser,
          status,
        });

        expectFailedState('unauthenticated');

        expect(next).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledWith(
          expect.objectContaining({
            name: 'AuthError',
            code: 'ACCOUNT_NOT_ACTIVE',
          })
        );
      }
    );
  });

  // Move the stubbed wall clock relative to subscription and response delivery to exercise
  // candidate expiry independently of timer callbacks.
  describe('access-token expiration', () => {
    it('accepts a token that remains valid throughout establishment', () => {
      const next = vi.fn();

      service.login(loginPayload).subscribe({ next });

      vi.mocked(Date.now).mockReturnValue(initialTime + 100);

      httpTesting.expectOne(`${baseUrl}/login`).flush({
        ...authResponse,
        expires_in: 1,
      });

      vi.mocked(Date.now).mockReturnValue(initialTime + 999);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
      expect(next).toHaveBeenCalledExactlyOnceWith(studentUser);
    });

    it.each([
      1000,
      1001,
    ])(
      'rejects a token after %i ms when its lifetime is one second',
      (elapsedTime) => {
        const error = vi.fn();

        service.login(loginPayload).subscribe({ error });

        vi.mocked(Date.now).mockReturnValue(
          initialTime + elapsedTime
        );

        httpTesting.expectOne(`${baseUrl}/login`).flush({
          ...authResponse,
          expires_in: 1,
        });

        expectFailedState('unavailable');

        expect(error).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledWith(
          expect.objectContaining({
            code: 'ACCESS_TOKEN_EXPIRED',
          })
        );

        httpTesting.expectNone(`${baseUrl}/me`);
      }
    );

    it.each([
      1000,
      1001,
    ])(
      'rejects a token that expires during Get Me after %i ms',
      (elapsedTime) => {
        const next = vi.fn();
        const error = vi.fn();

        service.login(loginPayload).subscribe({
          next,
          error,
        });

        vi.mocked(Date.now).mockReturnValue(initialTime + 500);

        httpTesting.expectOne(`${baseUrl}/login`).flush({
          ...authResponse,
          expires_in: 1,
        });

        const currentUserRequest = httpTesting.expectOne(
          `${baseUrl}/me`
        );

        vi.mocked(Date.now).mockReturnValue(
          initialTime + elapsedTime
        );

        currentUserRequest.flush(studentUser);

        expectFailedState('unavailable');

        expect(next).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledWith(
          expect.objectContaining({
            code: 'ACCESS_TOKEN_EXPIRED',
          })
        );
      }
    );

    it('rejects an unsafe lifetime in milliseconds', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush({
        ...authResponse,
        expires_in: Number.MAX_SAFE_INTEGER,
      });

      expectFailedState('unavailable');

      expect(error).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'INVALID_AUTH_RESPONSE',
        })
      );

      httpTesting.expectNone(`${baseUrl}/me`);
    });

    it('rejects an unsafe absolute expiration timestamp', () => {
      const error = vi.fn();

      const lifetime = Math.floor(
        Number.MAX_SAFE_INTEGER / 1000
      );

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush({
        ...authResponse,
        expires_in: lifetime,
      });

      expectFailedState('unavailable');

      expect(error).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'INVALID_AUTH_RESPONSE',
        })
      );

      httpTesting.expectNone(`${baseUrl}/me`);
    });

    it('calculates expiration from subscription time', () => {
      const login$ = service.login(loginPayload);

      vi.mocked(Date.now).mockReturnValue(initialTime + 5000);

      login$.subscribe();

      httpTesting.expectOne(`${baseUrl}/login`).flush({
        ...authResponse,
        expires_in: 1,
      });

      vi.mocked(Date.now).mockReturnValue(initialTime + 5999);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });
  });

  describe('login failure classification', () => {
    const failureCases = [
      {
        status: 401,
        code: 'INVALID_CREDENTIALS',
        expectedState: 'unauthenticated',
      },
      {
        status: 403,
        code: 'ACCOUNT_VERIFICATION_REQUIRED',
        expectedState: 'unauthenticated',
      },
      {
        status: 403,
        code: 'ACCOUNT_BANNED',
        expectedState: 'unauthenticated',
      },
      {
        status: 403,
        code: 'ACCOUNT_SUSPENDED',
        expectedState: 'unauthenticated',
      },
      {
        status: 403,
        code: 'UNTRUSTED_ORIGIN',
        expectedState: 'unavailable',
      },
      {
        status: 429,
        code: 'AUTH_RATE_LIMITED',
        expectedState: 'unavailable',
      },
      {
        status: 500,
        code: 'DATABASE_ERROR',
        expectedState: 'unavailable',
      },
      {
        status: 502,
        code: 'INVALID_AUTH_SERVICE_RESPONSE',
        expectedState: 'unavailable',
      },
      {
        status: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        expectedState: 'unavailable',
      },
      {
        status: 503,
        code: 'DATABASE_UNAVAILABLE',
        expectedState: 'unavailable',
      },
      {
        status: 401,
        code: 'UNKNOWN_ERROR',
        expectedState: 'unavailable',
      },
      {
        status: 503,
        code: 'INVALID_CREDENTIALS',
        expectedState: 'unavailable',
      },
      {
        status: 401,
        code: 'ACCOUNT_BANNED',
        expectedState: 'unavailable',
      },
    ] as const;

    it.each(failureCases)(
      'handles HTTP $status with $code as $expectedState',
      ({ status, code, expectedState }) => {
        const next = vi.fn();
        const error = vi.fn();

        const errorBody = {
          code,
          detail: 'Authentication request failed',
        };

        service.login(loginPayload).subscribe({
          next,
          error,
        });

        httpTesting.expectOne(`${baseUrl}/login`).flush(
          errorBody,
          {
            status,
            statusText: 'Error',
          }
        );

        expectFailedState(expectedState);

        expect(next).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledTimes(1);
        expect(error.mock.calls[0][0]).toBeInstanceOf(
          HttpErrorResponse
        );

        expect(error).toHaveBeenCalledWith(
          expect.objectContaining({
            status,
            error: errorBody,
          })
        );

        httpTesting.expectNone(`${baseUrl}/login`);
        httpTesting.expectNone(`${baseUrl}/me`);
      }
    );

    it('handles request validation failures', () => {
      const error = vi.fn();

      const errorBody = {
        detail: [
          {
            type: 'value_error',
            loc: ['body', 'email'],
            msg: 'Invalid value',
          },
        ],
      };

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        errorBody,
        {
          status: 422,
          statusText: 'Unprocessable Content',
        }
      );

      expectFailedState('unauthenticated');

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 422,
          error: errorBody,
        })
      );
    });

    it('does not treat an unstructured 401 as definitive', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        {
          detail: 'Unauthorized',
        },
        {
          status: 401,
          statusText: 'Unauthorized',
        }
      );

      expectFailedState('unavailable');
      expect(error).toHaveBeenCalledTimes(1);
    });

    it('handles network failures without retrying', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).error(
        new ProgressEvent('error')
      );

      expectFailedState('unavailable');

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 0,
        })
      );

      httpTesting.expectNone(`${baseUrl}/login`);
      httpTesting.expectNone(`${baseUrl}/me`);
    });

    it('handles timeout failures without retrying', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).error(
        new ProgressEvent('timeout')
      );

      expectFailedState('unavailable');

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 0,
        })
      );

      httpTesting.expectNone(`${baseUrl}/login`);
      httpTesting.expectNone(`${baseUrl}/me`);
    });

    it('preserves rate-limit response headers', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        {
          code: 'AUTH_RATE_LIMITED',
          detail: 'Too many authentication requests',
        },
        {
          status: 429,
          statusText: 'Too Many Requests',
          headers: {
            'Retry-After': '60',
          },
        }
      );

      expectFailedState('unavailable');

      expect(error).toHaveBeenCalledTimes(1);

      const response = error.mock.calls[0][0] as HttpErrorResponse;

      expect(response.status).toBe(429);
      expect(response.headers.get('Retry-After')).toBe('60');
    });
  });

  describe('current-user request failures', () => {
    const failureCases = [
      {
        status: 401,
        code: 'INVALID_ACCESS_TOKEN',
        expectedState: 'unavailable',
      },
      {
        status: 401,
        code: 'MISSING_ACCESS_TOKEN',
        expectedState: 'unavailable',
      },
      {
        status: 403,
        code: 'ACCOUNT_VERIFICATION_REQUIRED',
        expectedState: 'unauthenticated',
      },
      {
        status: 403,
        code: 'ACCOUNT_BANNED',
        expectedState: 'unauthenticated',
      },
      {
        status: 403,
        code: 'ACCOUNT_SUSPENDED',
        expectedState: 'unauthenticated',
      },
      {
        status: 503,
        code: 'DATABASE_UNAVAILABLE',
        expectedState: 'unavailable',
      },
      {
        status: 503,
        code: 'AUTH_SERVICE_UNAVAILABLE',
        expectedState: 'unavailable',
      },
      {
        status: 502,
        code: 'INVALID_AUTH_SERVICE_RESPONSE',
        expectedState: 'unavailable',
      },
      {
        status: 429,
        code: 'AUTH_RATE_LIMITED',
        expectedState: 'unavailable',
      },
    ] as const;

    it.each(failureCases)(
      'handles HTTP $status with $code as $expectedState',
      ({ status, code, expectedState }) => {
        const next = vi.fn();
        const error = vi.fn();

        const errorBody = {
          code,
          detail: 'Current-user request failed',
        };

        service.login(loginPayload).subscribe({
          next,
          error,
        });

        httpTesting.expectOne(`${baseUrl}/login`).flush(
          authResponse
        );

        httpTesting.expectOne(`${baseUrl}/me`).flush(
          errorBody,
          {
            status,
            statusText: 'Error',
          }
        );

        expectFailedState(expectedState);

        expect(next).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            status,
            error: errorBody,
          })
        );

        httpTesting.expectNone(`${baseUrl}/me`);
        httpTesting.expectNone(`${baseUrl}/refresh`);
      }
    );

    it('handles a network failure during current-user retrieval', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).error(
        new ProgressEvent('error')
      );

      expectFailedState('unavailable');

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 0,
        })
      );
    });
  });

  // Leave the first request or its identity lookup outstanding so a competing operation must
  // contend with the existing establishment slot.
  describe('concurrent authentication operations', () => {
    it('rejects overlapping login operations', () => {
      const firstNext = vi.fn();
      const secondError = vi.fn();

      service.login(loginPayload).subscribe({
        next: firstNext,
      });

      const firstRequest = httpTesting.expectOne(
        `${baseUrl}/login`
      );

      service.login(loginPayload).subscribe({
        error: secondError,
      });

      expect(secondError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTH_OPERATION_IN_PROGRESS',
        })
      );

      httpTesting.expectNone(`${baseUrl}/login`);

      expectNoAuthenticatedUser();

      firstRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);

      expect(firstNext).toHaveBeenCalledExactlyOnceWith(
        studentUser
      );
    });

    it('rejects verification while login is in progress', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe();

      const loginRequest = httpTesting.expectOne(
        `${baseUrl}/login`
      );

      service.verifyEmail(verifyEmailPayload).subscribe({
        error,
      });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTH_OPERATION_IN_PROGRESS',
        })
      );

      httpTesting.expectNone(`${baseUrl}/verify-email`);

      loginRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('rejects login while verification is in progress', () => {
      const error = vi.fn();

      service.verifyEmail(verifyEmailPayload).subscribe();

      const verificationRequest = httpTesting.expectOne(
        `${baseUrl}/verify-email`
      );

      service.login(loginPayload).subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTH_OPERATION_IN_PROGRESS',
        })
      );

      httpTesting.expectNone(`${baseUrl}/login`);

      verificationRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('keeps the operation active during current-user retrieval', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe();

      httpTesting.expectOne(`${baseUrl}/login`).flush(authResponse);

      const currentUserRequest = httpTesting.expectOne(
        `${baseUrl}/me`
      );

      service.login(loginPayload).subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTH_OPERATION_IN_PROGRESS',
        })
      );

      httpTesting.expectNone(`${baseUrl}/login`);

      currentUserRequest.flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('does not release the active operation when another is rejected', () => {
      const secondError = vi.fn();
      const thirdError = vi.fn();

      service.login(loginPayload).subscribe();

      const firstRequest = httpTesting.expectOne(
        `${baseUrl}/login`
      );

      service.login(loginPayload).subscribe({
        error: secondError,
      });

      service.verifyEmail(verifyEmailPayload).subscribe({
        error: thirdError,
      });

      expect(secondError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTH_OPERATION_IN_PROGRESS',
        })
      );

      expect(thirdError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTH_OPERATION_IN_PROGRESS',
        })
      );

      httpTesting.expectNone(`${baseUrl}/login`);
      httpTesting.expectNone(`${baseUrl}/verify-email`);

      firstRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });
  });

  describe('existing authenticated session', () => {
    it('rejects login without changing the existing session', () => {
      completeLogin(adminUser);

      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'ALREADY_AUTHENTICATED',
        })
      );

      httpTesting.expectNone(`${baseUrl}/login`);

      expectAuthenticatedUser(adminUser);
    });

    it('rejects verification without changing the existing session', () => {
      completeLogin(studentUser);

      const error = vi.fn();

      service.verifyEmail(verifyEmailPayload).subscribe({
        error,
      });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'ALREADY_AUTHENTICATED',
        })
      );

      httpTesting.expectNone(`${baseUrl}/verify-email`);

      expectAuthenticatedUser(studentUser);
    });
  });

  describe('Observable behaviour', () => {
    it('does not start login before subscription', () => {
      const login$ = service.login(loginPayload);

      httpTesting.expectNone(`${baseUrl}/login`);

      expect(service.state()).toEqual({
        status: 'initializing',
      });

      login$.subscribe();

      httpTesting.expectOne(`${baseUrl}/login`).flush(authResponse);
      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('does not start verification before subscription', () => {
      const verification$ = service.verifyEmail(
        verifyEmailPayload
      );

      httpTesting.expectNone(`${baseUrl}/verify-email`);

      verification$.subscribe();

      httpTesting.expectOne(`${baseUrl}/verify-email`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('does not reserve an operation for an unsubscribed Observable', () => {
      service.login(loginPayload);

      service.verifyEmail(verifyEmailPayload).subscribe();

      httpTesting.expectNone(`${baseUrl}/login`);

      httpTesting.expectOne(`${baseUrl}/verify-email`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('checks authentication state when an Observable is subscribed', () => {
      const login$ = service.login(loginPayload);

      completeLogin();

      const error = vi.fn();

      login$.subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'ALREADY_AUTHENTICATED',
        })
      );

      httpTesting.expectNone(`${baseUrl}/login`);

      expectAuthenticatedUser(studentUser);
    });
  });

  // Detach the caller while HTTP is pending, then deliver success or failure to check how the
  // service settles the shared operation independently of its subscribers.
  describe('interactive operation lifetime', () => {
    it('continues login after the subscriber unsubscribes', () => {
      const next = vi.fn();
      const error = vi.fn();
      const complete = vi.fn();

      const subscription = service.login(loginPayload).subscribe({
        next,
        error,
        complete,
      });

      const request = httpTesting.expectOne(`${baseUrl}/login`);

      subscription.unsubscribe();

      expect(request.cancelled).toBe(false);
      expectNoAuthenticatedUser();
      httpTesting.expectNone(`${baseUrl}/me`);

      request.flush(authResponse);

      expectNoAuthenticatedUser();

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
      expect(next).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(complete).not.toHaveBeenCalled();
    });

    it('continues current-user validation after unsubscription', () => {
      const next = vi.fn();
      const error = vi.fn();
      const complete = vi.fn();

      const subscription = service.login(loginPayload).subscribe({
        next,
        error,
        complete,
      });

      httpTesting.expectOne(`${baseUrl}/login`).flush(authResponse);

      const currentUserRequest = httpTesting.expectOne(
        `${baseUrl}/me`
      );

      subscription.unsubscribe();

      expect(currentUserRequest.cancelled).toBe(false);
      expectNoAuthenticatedUser();

      currentUserRequest.flush(studentUser);

      expectAuthenticatedUser(studentUser);
      expect(next).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(complete).not.toHaveBeenCalled();
    });

    it('blocks another login until the detached login settles', () => {
      const subscription = service.login(loginPayload).subscribe();
      const request = httpTesting.expectOne(`${baseUrl}/login`);

      subscription.unsubscribe();

      expect(request.cancelled).toBe(false);

      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTH_OPERATION_IN_PROGRESS',
        })
      );

      httpTesting.expectNone(`${baseUrl}/login`);

      request.flush(
        {
          code: 'INVALID_CREDENTIALS',
          detail: 'Invalid email or password',
        },
        {
          status: 401,
          statusText: 'Unauthorized',
        }
      );

      expectFailedState('unauthenticated');
      httpTesting.expectNone(`${baseUrl}/me`);

      completeLogin();

      expectAuthenticatedUser(studentUser);
    });

    it('blocks another login until detached current-user retrieval settles', () => {
      const subscription = service.login(loginPayload).subscribe();

      httpTesting.expectOne(`${baseUrl}/login`).flush(authResponse);

      const currentUserRequest = httpTesting.expectOne(
        `${baseUrl}/me`
      );

      subscription.unsubscribe();

      expect(currentUserRequest.cancelled).toBe(false);

      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTH_OPERATION_IN_PROGRESS',
        })
      );

      httpTesting.expectNone(`${baseUrl}/login`);
      expectNoAuthenticatedUser();

      currentUserRequest.flush({});

      expectFailedState('unavailable');

      completeLogin();

      expectAuthenticatedUser(studentUser);
    });

    it('continues email verification after unsubscription', () => {
      const next = vi.fn();
      const error = vi.fn();
      const complete = vi.fn();

      const subscription = service.verifyEmail(
        verifyEmailPayload
      ).subscribe({ next, error, complete });

      const request = httpTesting.expectOne(
        `${baseUrl}/verify-email`
      );

      subscription.unsubscribe();

      expect(request.cancelled).toBe(false);
      expectNoAuthenticatedUser();

      request.flush(authResponse);

      expectNoAuthenticatedUser();

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
      expect(next).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(complete).not.toHaveBeenCalled();
    });

    it('handles a detached login failure without notifying its subscriber', () => {
      const next = vi.fn();
      const error = vi.fn();
      const complete = vi.fn();

      const subscription = service.login(loginPayload).subscribe({
        next,
        error,
        complete,
      });

      const request = httpTesting.expectOne(`${baseUrl}/login`);

      subscription.unsubscribe();

      expect(request.cancelled).toBe(false);

      request.error(new ProgressEvent('error'));

      expectFailedState('unavailable');
      expect(next).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(complete).not.toHaveBeenCalled();
      httpTesting.expectNone(`${baseUrl}/me`);

      completeLogin();

      expectAuthenticatedUser(studentUser);
    });
  });

  describe('recovery after failure', () => {
    it('allows login after invalid credentials', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        {
          code: 'INVALID_CREDENTIALS',
          detail: 'Invalid email or password',
        },
        {
          status: 401,
          statusText: 'Unauthorized',
        }
      );

      expectFailedState('unauthenticated');
      expect(error).toHaveBeenCalledTimes(1);

      completeLogin();

      expectAuthenticatedUser(studentUser);
    });

    it('allows login after a temporary network failure', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).error(
        new ProgressEvent('error')
      );

      expectFailedState('unavailable');
      expect(error).toHaveBeenCalledTimes(1);

      completeLogin();

      expectAuthenticatedUser(studentUser);
    });

    it('allows login after a malformed authentication response', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush({});

      expectFailedState('unavailable');
      expect(error).toHaveBeenCalledTimes(1);

      completeLogin();

      expectAuthenticatedUser(studentUser);
    });

    it('allows login after a malformed current-user response', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush(authResponse);
      httpTesting.expectOne(`${baseUrl}/me`).flush({});

      expectFailedState('unavailable');
      expect(error).toHaveBeenCalledTimes(1);

      completeLogin();

      expectAuthenticatedUser(studentUser);
    });

    it('uses the new candidate token after a failed session establishment', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush({
        ...authResponse,
        access_token: 'first-token',
      });

      const firstCurrentUserRequest = httpTesting.expectOne(
        `${baseUrl}/me`
      );

      expect(
        firstCurrentUserRequest.request.headers.get('Authorization')
      ).toBe('Bearer first-token');

      firstCurrentUserRequest.flush(
        {
          code: 'DATABASE_UNAVAILABLE',
          detail: 'Database temporarily unavailable',
        },
        {
          status: 503,
          statusText: 'Service Unavailable',
        }
      );

      expectFailedState('unavailable');
      expect(error).toHaveBeenCalledTimes(1);

      service.login(loginPayload).subscribe();

      httpTesting.expectOne(`${baseUrl}/login`).flush({
        ...authResponse,
        access_token: 'second-token',
      });

      const secondCurrentUserRequest = httpTesting.expectOne(
        `${baseUrl}/me`
      );

      expect(
        secondCurrentUserRequest.request.headers.get('Authorization')
      ).toBe('Bearer second-token');

      secondCurrentUserRequest.flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('allows verification after an unsuccessful login', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        {
          code: 'ACCOUNT_VERIFICATION_REQUIRED',
          detail: 'Complete account verification before continuing',
        },
        {
          status: 403,
          statusText: 'Forbidden',
        }
      );

      expectFailedState('unauthenticated');
      expect(error).toHaveBeenCalledTimes(1);

      service.verifyEmail(verifyEmailPayload).subscribe();

      httpTesting.expectOne(`${baseUrl}/verify-email`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });
  });
});
