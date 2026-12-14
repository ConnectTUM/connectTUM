/**
 * Exercises startup and recovery restoration through mocked refresh and
 * current-user responses. The suite checks when state becomes visible, which
 * failures permit recovery, and how callers share or contend for one operation.
 * The HTTP fixtures stand in for responses from the cookie-backed server flow.
 */
import {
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
import {
  AuthResponse,
  CurrentUserResponse,
  LoginRequest,
  VerifyEmailRequest,
} from './auth.models';
import { AuthService } from './auth.service';

describe('AuthService session restoration', () => {
  let service: AuthService;
  let httpTesting: HttpTestingController;

  const baseUrl = '/api/v1/auth';
  const initialTime = Date.UTC(2026, 0, 1, 12, 0, 0);

  const authResponse: AuthResponse = {
    access_token: 'restored-access-token',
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

  const loginPayload: LoginRequest = {
    email: 'student@tum.de',
    password: 'Password123',
  };

  const verifyEmailPayload: VerifyEmailRequest = {
    email: 'student@tum.de',
    code: '012345',
  };

  function expectNoAuthenticatedUser(): void {
    expect(service.isAuthenticated()).toBe(false);
    expect(service.currentUser()).toBeNull();
    expect(service.isAdmin()).toBe(false);
  }

  function expectResolvedState(
    status: 'unauthenticated' | 'unavailable'
  ): void {
    expect(service.state()).toEqual({ status });
    expect(service.isInitializing()).toBe(false);

    expectNoAuthenticatedUser();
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

  function completeRestoration(
    user: CurrentUserResponse = studentUser
  ): void {
    service.restoreSession().subscribe();

    httpTesting.expectOne(`${baseUrl}/refresh`).flush(
      authResponse
    );

    httpTesting.expectOne(`${baseUrl}/me`).flush(user);
  }

  function resolveAsUnauthenticated(): void {
    service.restoreSession().subscribe();

    httpTesting.expectOne(`${baseUrl}/refresh`).flush(
      {
        code: 'MISSING_REFRESH_TOKEN',
        detail: 'Missing refresh token',
      },
      {
        status: 401,
        statusText: 'Unauthorized',
      }
    );

    expectResolvedState('unauthenticated');
  }

  function resolveAsUnavailable(): void {
    service.restoreSession().subscribe();

    httpTesting.expectOne(`${baseUrl}/refresh`).error(
      new ProgressEvent('error')
    );

    expectResolvedState('unavailable');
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

  // The refresh response supplies a candidate bearer. The separately controlled current-user
  // response makes the interval before authenticated state is published observable.
  describe('successful restoration', () => {
    it('restores an authenticated student session', () => {
      const next = vi.fn();
      const error = vi.fn();
      const complete = vi.fn();

      service.restoreSession().subscribe({
        next,
        error,
        complete,
      });

      const refreshRequest = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      expect(refreshRequest.request.method).toBe('POST');
      expect(refreshRequest.request.body).toBeNull();

      expect(
        refreshRequest.request.context.get(AUTH_MODE)
      ).toBe('none');

      expect(
        refreshRequest.request.headers.has('Authorization')
      ).toBe(false);

      refreshRequest.flush(authResponse);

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

      expect(next).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(error).not.toHaveBeenCalled();
      expect(complete).toHaveBeenCalledTimes(1);
    });

    it('restores an authenticated administrator session', () => {
      completeRestoration(adminUser);

      expectAuthenticatedUser(adminUser);
    });

    it('remains initializing while waiting for refresh', () => {
      service.restoreSession().subscribe();

      const refreshRequest = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      expect(service.isInitializing()).toBe(true);
      expectNoAuthenticatedUser();

      httpTesting.expectNone(`${baseUrl}/me`);

      refreshRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('remains initializing while retrieving the current user', () => {
      const next = vi.fn();

      service.restoreSession().subscribe({ next });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        authResponse
      );

      const currentUserRequest = httpTesting.expectOne(
        `${baseUrl}/me`
      );

      expect(service.isInitializing()).toBe(true);
      expectNoAuthenticatedUser();

      expect(next).not.toHaveBeenCalled();

      currentUserRequest.flush(studentUser);

      expectAuthenticatedUser(studentUser);

      expect(next).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it('resolves authentication state before notifying subscribers', () => {
      const next = vi.fn(() => {
        expectAuthenticatedUser(studentUser);
      });

      service.restoreSession().subscribe({ next });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expect(next).toHaveBeenCalledExactlyOnceWith(undefined);
    });
  });

  describe('restoration eligibility', () => {
    it('does not start restoration before subscription', () => {
      const restoration$ = service.restoreSession();

      httpTesting.expectNone(`${baseUrl}/refresh`);

      restoration$.subscribe();

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('does not restore an already authenticated session', () => {
      completeRestoration();

      const next = vi.fn();
      const complete = vi.fn();

      service.restoreSession().subscribe({
        next,
        complete,
      });

      httpTesting.expectNone(`${baseUrl}/refresh`);
      httpTesting.expectNone(`${baseUrl}/me`);

      expectAuthenticatedUser(studentUser);

      expect(next).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(complete).toHaveBeenCalledTimes(1);
    });

    it('does not repeat restoration after a definitive failure', () => {
      resolveAsUnauthenticated();

      const next = vi.fn();
      const complete = vi.fn();

      service.restoreSession().subscribe({
        next,
        complete,
      });

      httpTesting.expectNone(`${baseUrl}/refresh`);
      httpTesting.expectNone(`${baseUrl}/me`);

      expectResolvedState('unauthenticated');

      expect(next).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(complete).toHaveBeenCalledTimes(1);
    });

    it('permits restoration from the unavailable state after cooldown', () => {
      resolveAsUnavailable();

      vi.mocked(Date.now).mockReturnValue(initialTime + 30_000);

      service.restoreSession().subscribe();

      const refreshRequest = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      expect(service.isInitializing()).toBe(true);

      refreshRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('checks restoration eligibility at subscription time', () => {
      const restoration$ = service.restoreSession();

      completeRestoration();

      const next = vi.fn();

      restoration$.subscribe({ next });

      httpTesting.expectNone(`${baseUrl}/refresh`);

      expectAuthenticatedUser(studentUser);

      expect(next).toHaveBeenCalledExactlyOnceWith(undefined);
    });
  });

  // Compare structured rejections with ambiguous transport or response failures to distinguish
  // anonymous state from a session that can still recover.
  describe('refresh failure classification', () => {
    const failureCases = [
      {
        status: 401,
        code: 'MISSING_REFRESH_TOKEN',
        expectedState: 'unauthenticated',
      },
      {
        status: 401,
        code: 'INVALID_REFRESH_TOKEN',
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
        code: 'INVALID_CREDENTIALS',
        expectedState: 'unavailable',
      },
      {
        status: 400,
        code: 'INVALID_VERIFICATION_CODE',
        expectedState: 'unavailable',
      },
      {
        status: 503,
        code: 'INVALID_REFRESH_TOKEN',
        expectedState: 'unavailable',
      },
      {
        status: 401,
        code: 'UNKNOWN_ERROR',
        expectedState: 'unavailable',
      },
    ] as const;

    it.each(failureCases)(
      'resolves HTTP $status with $code as $expectedState',
      ({ status, code, expectedState }) => {
        const next = vi.fn();
        const error = vi.fn();
        const complete = vi.fn();

        service.restoreSession().subscribe({
          next,
          error,
          complete,
        });

        httpTesting.expectOne(`${baseUrl}/refresh`).flush(
          {
            code,
            detail: 'Restoration failed',
          },
          {
            status,
            statusText: 'Error',
          }
        );

        expectResolvedState(expectedState);

        expect(next).toHaveBeenCalledExactlyOnceWith(undefined);
        expect(error).not.toHaveBeenCalled();
        expect(complete).toHaveBeenCalledTimes(1);

        httpTesting.expectNone(`${baseUrl}/refresh`);
        httpTesting.expectNone(`${baseUrl}/me`);
      }
    );

    it('treats an unstructured 401 response as unavailable', () => {
      const error = vi.fn();
      const complete = vi.fn();

      service.restoreSession().subscribe({
        error,
        complete,
      });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        {
          detail: 'Unauthorized',
        },
        {
          status: 401,
          statusText: 'Unauthorized',
        }
      );

      expectResolvedState('unavailable');

      expect(error).not.toHaveBeenCalled();
      expect(complete).toHaveBeenCalledTimes(1);
    });

    it('treats HTTP 422 during restoration as unavailable', () => {
      const error = vi.fn();

      service.restoreSession().subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        {
          detail: [],
        },
        {
          status: 422,
          statusText: 'Unprocessable Content',
        }
      );

      expectResolvedState('unavailable');

      expect(error).not.toHaveBeenCalled();
    });

    it.each([
      'error',
      'timeout',
    ])(
      'handles a transport %s without retrying',
      (eventType) => {
        const next = vi.fn();
        const error = vi.fn();
        const complete = vi.fn();

        service.restoreSession().subscribe({
          next,
          error,
          complete,
        });

        httpTesting.expectOne(`${baseUrl}/refresh`).error(
          new ProgressEvent(eventType)
        );

        expectResolvedState('unavailable');

        expect(next).toHaveBeenCalledExactlyOnceWith(undefined);
        expect(error).not.toHaveBeenCalled();
        expect(complete).toHaveBeenCalledTimes(1);

        httpTesting.expectNone(`${baseUrl}/refresh`);
        httpTesting.expectNone(`${baseUrl}/me`);
      }
    );
  });

  describe('restoration response validation', () => {
    it.each([
      {
        description: 'null authentication response',
        response: null,
      },
      {
        description: 'empty authentication response',
        response: {},
      },
      {
        description: 'invalid access token',
        response: {
          ...authResponse,
          access_token: '',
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
      const error = vi.fn();
      const complete = vi.fn();

      service.restoreSession().subscribe({
        error,
        complete,
      });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        response,
        {
          status: 200,
          statusText: 'OK',
        }
      );

      expectResolvedState('unavailable');

      expect(error).not.toHaveBeenCalled();
      expect(complete).toHaveBeenCalledTimes(1);

      httpTesting.expectNone(`${baseUrl}/me`);
    });

    it.each([
      {
        description: 'null current-user response',
        response: null,
      },
      {
        description: 'empty current-user response',
        response: {},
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
    ])('rejects $description', ({ response }) => {
      const error = vi.fn();
      const complete = vi.fn();

      service.restoreSession().subscribe({
        error,
        complete,
      });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(
        response,
        {
          status: 200,
          statusText: 'OK',
        }
      );

      expectResolvedState('unavailable');

      expect(error).not.toHaveBeenCalled();
      expect(complete).toHaveBeenCalledTimes(1);
    });

    it.each([
      'suspended',
      'banned',
    ] as const)(
      'does not restore a structurally valid %s account',
      (status) => {
        const error = vi.fn();

        service.restoreSession().subscribe({ error });

        httpTesting.expectOne(`${baseUrl}/refresh`).flush(
          authResponse
        );

        httpTesting.expectOne(`${baseUrl}/me`).flush({
          ...studentUser,
          status,
        });

        expectResolvedState('unauthenticated');

        expect(error).not.toHaveBeenCalled();
      }
    );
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
        status: 429,
        code: 'AUTH_RATE_LIMITED',
        expectedState: 'unavailable',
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
    ] as const;

    it.each(failureCases)(
      'resolves HTTP $status with $code as $expectedState',
      ({ status, code, expectedState }) => {
        const error = vi.fn();
        const complete = vi.fn();

        service.restoreSession().subscribe({
          error,
          complete,
        });

        httpTesting.expectOne(`${baseUrl}/refresh`).flush(
          authResponse
        );

        httpTesting.expectOne(`${baseUrl}/me`).flush(
          {
            code,
            detail: 'Current-user request failed',
          },
          {
            status,
            statusText: 'Error',
          }
        );

        expectResolvedState(expectedState);

        expect(error).not.toHaveBeenCalled();
        expect(complete).toHaveBeenCalledTimes(1);

        httpTesting.expectNone(`${baseUrl}/refresh`);
        httpTesting.expectNone(`${baseUrl}/me`);
      }
    );

    it('handles a network failure during current-user retrieval', () => {
      const error = vi.fn();

      service.restoreSession().subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).error(
        new ProgressEvent('error')
      );

      expectResolvedState('unavailable');

      expect(error).not.toHaveBeenCalled();
    });
  });

  // Advance the stubbed clock while a response is held to check the lifetime across both stages.
  describe('token expiration', () => {
    it('rejects a token that expires before refresh completes', () => {
      service.restoreSession().subscribe();

      vi.mocked(Date.now).mockReturnValue(initialTime + 1000);

      httpTesting.expectOne(`${baseUrl}/refresh`).flush({
        ...authResponse,
        expires_in: 1,
      });

      expectResolvedState('unavailable');

      httpTesting.expectNone(`${baseUrl}/me`);
    });

    it('rejects a token that expires during current-user retrieval', () => {
      service.restoreSession().subscribe();

      vi.mocked(Date.now).mockReturnValue(initialTime + 500);

      httpTesting.expectOne(`${baseUrl}/refresh`).flush({
        ...authResponse,
        expires_in: 1,
      });

      vi.mocked(Date.now).mockReturnValue(initialTime + 1000);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectResolvedState('unavailable');
    });

    it('accepts a token that remains valid throughout restoration', () => {
      service.restoreSession().subscribe();

      vi.mocked(Date.now).mockReturnValue(initialTime + 500);

      httpTesting.expectOne(`${baseUrl}/refresh`).flush({
        ...authResponse,
        expires_in: 1,
      });

      vi.mocked(Date.now).mockReturnValue(initialTime + 999);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('rejects an unsafe token lifetime', () => {
      service.restoreSession().subscribe();

      httpTesting.expectOne(`${baseUrl}/refresh`).flush({
        ...authResponse,
        expires_in: Number.MAX_SAFE_INTEGER,
      });

      expectResolvedState('unavailable');

      httpTesting.expectNone(`${baseUrl}/me`);
    });
  });

  // Subscribe additional callers before flushing responses, including during current-user lookup,
  // so duplicate requests would be visible to the HTTP controller.
  describe('single-flight restoration', () => {
    it('shares restoration between concurrent callers', () => {
      const firstNext = vi.fn();
      const secondNext = vi.fn();
      const thirdNext = vi.fn();

      service.restoreSession().subscribe({
        next: firstNext,
      });

      service.restoreSession().subscribe({
        next: secondNext,
      });

      service.restoreSession().subscribe({
        next: thirdNext,
      });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);

      expect(firstNext).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(secondNext).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(thirdNext).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it('shares restoration between subscriptions to the same Observable', () => {
      const restoration$ = service.restoreSession();

      const firstNext = vi.fn();
      const secondNext = vi.fn();

      restoration$.subscribe({ next: firstNext });
      restoration$.subscribe({ next: secondNext });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);

      expect(firstNext).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(secondNext).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it('joins restoration during current-user retrieval', () => {
      const firstNext = vi.fn();
      const secondNext = vi.fn();

      service.restoreSession().subscribe({
        next: firstNext,
      });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        authResponse
      );

      service.restoreSession().subscribe({
        next: secondNext,
      });

      httpTesting.expectNone(`${baseUrl}/refresh`);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);

      expect(firstNext).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(secondNext).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it('resolves all subscribers after a shared restoration failure', () => {
      const firstNext = vi.fn();
      const firstError = vi.fn();
      const secondNext = vi.fn();
      const secondError = vi.fn();

      service.restoreSession().subscribe({
        next: firstNext,
        error: firstError,
      });

      service.restoreSession().subscribe({
        next: secondNext,
        error: secondError,
      });

      httpTesting.expectOne(`${baseUrl}/refresh`).error(
        new ProgressEvent('error')
      );

      expectResolvedState('unavailable');

      expect(firstNext).toHaveBeenCalledExactlyOnceWith(undefined);
      expect(secondNext).toHaveBeenCalledExactlyOnceWith(undefined);

      expect(firstError).not.toHaveBeenCalled();
      expect(secondError).not.toHaveBeenCalled();
    });

    it('starts a new operation after a shared restoration failure and cooldown', () => {
      service.restoreSession().subscribe();
      service.restoreSession().subscribe();

      httpTesting.expectOne(`${baseUrl}/refresh`).error(
        new ProgressEvent('error')
      );

      expectResolvedState('unavailable');

      vi.mocked(Date.now).mockReturnValue(initialTime + 30_000);

      completeRestoration();

      expectAuthenticatedUser(studentUser);
    });
  });

  // Unsubscribing removes an observer while the service still owns the request. Complete the held
  // HTTP phases to observe final state and eligibility for later operations.
  describe('restoration subscription cancellation', () => {
    it('continues refresh after the original subscriber unsubscribes', () => {
      const next = vi.fn();

      const subscription = service.restoreSession().subscribe({
        next,
      });

      const refreshRequest = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      subscription.unsubscribe();

      expect(refreshRequest.cancelled).toBe(false);

      refreshRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);

      expect(next).not.toHaveBeenCalled();
    });

    it('continues current-user retrieval after unsubscription', () => {
      const next = vi.fn();

      const subscription = service.restoreSession().subscribe({
        next,
      });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        authResponse
      );

      const currentUserRequest = httpTesting.expectOne(
        `${baseUrl}/me`
      );

      subscription.unsubscribe();

      expect(currentUserRequest.cancelled).toBe(false);

      currentUserRequest.flush(studentUser);

      expectAuthenticatedUser(studentUser);

      expect(next).not.toHaveBeenCalled();
    });

    it('allows another subscriber to join an abandoned restoration', () => {
      const subscription = service.restoreSession().subscribe();

      const refreshRequest = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      subscription.unsubscribe();

      const next = vi.fn();

      service.restoreSession().subscribe({ next });

      httpTesting.expectNone(`${baseUrl}/refresh`);

      expect(refreshRequest.cancelled).toBe(false);

      refreshRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);

      expect(next).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it('keeps restoration active when all subscribers unsubscribe', () => {
      const first = service.restoreSession().subscribe();
      const second = service.restoreSession().subscribe();

      const refreshRequest = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      first.unsubscribe();
      second.unsubscribe();

      expect(refreshRequest.cancelled).toBe(false);

      refreshRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('resolves a failed restoration without active subscribers', () => {
      const subscription = service.restoreSession().subscribe();

      const refreshRequest = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      subscription.unsubscribe();

      refreshRequest.error(new ProgressEvent('error'));

      expectResolvedState('unavailable');

      vi.mocked(Date.now).mockReturnValue(initialTime + 30_000);

      completeRestoration();

      expectAuthenticatedUser(studentUser);
    });
  });

  describe('interactive authentication coordination', () => {
    it('rejects login while restoration is in progress', () => {
      const error = vi.fn();

      service.restoreSession().subscribe();

      const refreshRequest = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      service.login(loginPayload).subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTH_OPERATION_IN_PROGRESS',
        })
      );

      httpTesting.expectNone(`${baseUrl}/login`);

      refreshRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('rejects verification while restoration is in progress', () => {
      const error = vi.fn();

      service.restoreSession().subscribe();

      const refreshRequest = httpTesting.expectOne(
        `${baseUrl}/refresh`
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

      refreshRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('rejects login during restoration current-user retrieval', () => {
      const error = vi.fn();

      service.restoreSession().subscribe();

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        authResponse
      );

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

    it('rejects restoration while login is in progress', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe();

      const loginRequest = httpTesting.expectOne(
        `${baseUrl}/login`
      );

      service.restoreSession().subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTH_OPERATION_IN_PROGRESS',
        })
      );

      httpTesting.expectNone(`${baseUrl}/refresh`);

      loginRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('rejects restoration while verification is in progress', () => {
      const error = vi.fn();

      service.verifyEmail(verifyEmailPayload).subscribe();

      const verificationRequest = httpTesting.expectOne(
        `${baseUrl}/verify-email`
      );

      service.restoreSession().subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTH_OPERATION_IN_PROGRESS',
        })
      );

      httpTesting.expectNone(`${baseUrl}/refresh`);

      verificationRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('allows login after restoration finds no session', () => {
      resolveAsUnauthenticated();

      service.login(loginPayload).subscribe();

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('allows verification after restoration finds no session', () => {
      resolveAsUnauthenticated();

      service.verifyEmail(verifyEmailPayload).subscribe();

      httpTesting.expectOne(`${baseUrl}/verify-email`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });

    it('allows login after a temporary restoration failure', () => {
      resolveAsUnavailable();

      service.login(loginPayload).subscribe();

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expectAuthenticatedUser(studentUser);
    });
  });

  describe('interactive failure state classification', () => {
    it('marks the session unavailable after a login network failure', () => {
      resolveAsUnauthenticated();

      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).error(
        new ProgressEvent('error')
      );

      expectResolvedState('unavailable');

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 0,
        })
      );
    });

    it('marks the session unavailable after a login service failure', () => {
      resolveAsUnauthenticated();

      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        {
          code: 'AUTH_SERVICE_UNAVAILABLE',
          detail: 'Authentication service unavailable',
        },
        {
          status: 503,
          statusText: 'Service Unavailable',
        }
      );

      expectResolvedState('unavailable');

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 503,
        })
      );
    });

    it('marks the session unavailable after a verification network failure', () => {
      resolveAsUnauthenticated();

      const error = vi.fn();

      service.verifyEmail(verifyEmailPayload).subscribe({
        error,
      });

      httpTesting.expectOne(`${baseUrl}/verify-email`).error(
        new ProgressEvent('error')
      );

      expectResolvedState('unavailable');

      expect(error).toHaveBeenCalledTimes(1);
    });

    it('marks the session unavailable after malformed login data', () => {
      resolveAsUnauthenticated();

      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush({});

      expectResolvedState('unavailable');

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'INVALID_AUTH_RESPONSE',
        })
      );
    });

    it('marks the session unavailable after a temporary Get Me failure', () => {
      resolveAsUnauthenticated();

      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).error(
        new ProgressEvent('error')
      );

      expectResolvedState('unavailable');

      expect(error).toHaveBeenCalledTimes(1);
    });

    it('resolves unavailable state after a definitive login failure', () => {
      resolveAsUnavailable();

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

      expectResolvedState('unauthenticated');

      expect(error).toHaveBeenCalledTimes(1);
    });

    it('preserves unavailable state after another temporary failure', () => {
      resolveAsUnavailable();

      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).error(
        new ProgressEvent('error')
      );

      expectResolvedState('unavailable');

      expect(error).toHaveBeenCalledTimes(1);
    });
  });
});
