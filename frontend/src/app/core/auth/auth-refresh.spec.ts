/**
 * Exercises access-token retrieval and renewal with the real AuthService,
 * controlled HTTP responses and a stubbed clock. The suite covers refresh
 * margins, shared operations, fallback and retry restrictions.
 */
import { provideHttpClient } from '@angular/common/http';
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

describe('AuthService access-token renewal', () => {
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
    access_token: 'original-access-token',
    expires_in: 3600,
    token_type: 'bearer',
  };

  const refreshedResponse: AuthResponse = {
    ...authResponse,
    access_token: 'refreshed-access-token',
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

  // Move the wall clock without firing timers to isolate the access-time renewal and cooldown
  // checks.
  function setElapsedTime(milliseconds: number): void {
    vi.mocked(Date.now).mockReturnValue(
      initialTime + milliseconds
    );
  }

  function completeLogin(
    response: AuthResponse = authResponse
  ): void {
    service.login(loginPayload).subscribe();

    httpTesting.expectOne(`${baseUrl}/login`).flush(response);
    httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);
  }

  function completeRefresh(
    response: AuthResponse = refreshedResponse,
    user: CurrentUserResponse = studentUser
  ): void {
    httpTesting.expectOne(`${baseUrl}/refresh`).flush(response);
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
  }

  function failRefreshTemporarily(): void {
    httpTesting.expectOne(`${baseUrl}/refresh`).flush(
      {
        code: 'AUTH_SERVICE_UNAVAILABLE',
        detail: 'Authentication service unavailable',
      },
      {
        status: 503,
        statusText: 'Service Unavailable',
      }
    );
  }

  function expectResolvedState(
    status: 'unauthenticated' | 'unavailable'
  ): void {
    expect(service.state()).toEqual({ status });
    expect(service.isAuthenticated()).toBe(false);
    expect(service.isInitializing()).toBe(false);
    expect(service.currentUser()).toBeNull();
    expect(service.isAdmin()).toBe(false);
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

  describe('access-token retrieval', () => {
    it('returns the existing access token without an HTTP request', () => {
      completeLogin();

      const next = vi.fn();

      service.getAccessToken().subscribe({ next });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        authResponse.access_token
      );

      httpTesting.expectNone(() => true);
    });

    it('rejects token retrieval when unauthenticated', () => {
      resolveAsUnauthenticated();

      const error = vi.fn();

      service.getAccessToken().subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTHENTICATION_REQUIRED',
        })
      );

      httpTesting.expectNone(() => true);
    });

    it('restores a session before returning an access token', () => {
      const next = vi.fn();

      service.getAccessToken().subscribe({ next });

      expect(next).not.toHaveBeenCalled();

      completeRefresh();

      expect(next).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );

      expect(service.isAuthenticated()).toBe(true);
    });

    it('joins an ongoing startup restoration', () => {
      const restorationNext = vi.fn();
      const tokenNext = vi.fn();

      service.restoreSession().subscribe({
        next: restorationNext,
      });

      service.getAccessToken().subscribe({
        next: tokenNext,
      });

      completeRefresh();

      expect(restorationNext).toHaveBeenCalledExactlyOnceWith(
        undefined
      );

      expect(tokenNext).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );
    });

    it('rejects token retrieval when restoration finds no session', () => {
      const error = vi.fn();

      service.getAccessToken().subscribe({ error });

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

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTHENTICATION_REQUIRED',
        })
      );

      expectResolvedState('unauthenticated');
    });

    it('rejects token retrieval after temporary restoration failure', () => {
      const error = vi.fn();

      service.getAccessToken().subscribe({ error });

      failRefreshTemporarily();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'SESSION_UNAVAILABLE',
        })
      );

      expectResolvedState('unavailable');
    });

    it('does not retrieve a token before subscription', () => {
      const token$ = service.getAccessToken();

      httpTesting.expectNone(() => true);

      const next = vi.fn();

      token$.subscribe({ next });

      completeRefresh();

      expect(next).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );
    });
  });

  describe('refresh margin', () => {
    it('returns the existing token immediately before its refresh boundary', () => {
      completeLogin();

      setElapsedTime(3_539_999);

      const next = vi.fn();

      service.getAccessToken().subscribe({ next });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        authResponse.access_token
      );

      httpTesting.expectNone(() => true);
    });

    it('refreshes at the exact sixty-second margin', () => {
      completeLogin();

      setElapsedTime(3_540_000);

      const next = vi.fn();

      service.getAccessToken().subscribe({ next });

      expect(next).not.toHaveBeenCalled();

      completeRefresh();

      expect(next).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );
    });

    it('uses a proportional margin for a short-lived token', () => {
      completeLogin({
        ...authResponse,
        expires_in: 10,
      });

      setElapsedTime(8999);

      const beforeBoundary = vi.fn();

      service.getAccessToken().subscribe({
        next: beforeBoundary,
      });

      expect(beforeBoundary).toHaveBeenCalledExactlyOnceWith(
        authResponse.access_token
      );

      httpTesting.expectNone(() => true);

      setElapsedTime(9000);

      const atBoundary = vi.fn();

      service.getAccessToken().subscribe({
        next: atBoundary,
      });

      completeRefresh();

      expect(atBoundary).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );
    });

    it('refreshes instead of returning an expired access token', () => {
      completeLogin();

      setElapsedTime(3_600_000);

      const next = vi.fn();

      service.getAccessToken().subscribe({ next });

      expect(next).not.toHaveBeenCalled();

      completeRefresh();

      expect(next).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );
    });
  });

  describe('explicit refresh', () => {
    it('renews an authenticated session using the refresh endpoint', () => {
      completeLogin();

      const next = vi.fn();
      const error = vi.fn();
      const complete = vi.fn();

      service.refreshAccessToken().subscribe({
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

      refreshRequest.flush(refreshedResponse);

      const currentUserRequest = httpTesting.expectOne(
        `${baseUrl}/me`
      );

      expect(
        currentUserRequest.request.headers.get('Authorization')
      ).toBe(`Bearer ${refreshedResponse.access_token}`);

      expect(next).not.toHaveBeenCalled();

      currentUserRequest.flush(studentUser);

      expect(next).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );

      expect(error).not.toHaveBeenCalled();
      expect(complete).toHaveBeenCalledTimes(1);
    });

    it('updates the stored access token and current user', () => {
      completeLogin();

      service.refreshAccessToken().subscribe();

      completeRefresh(refreshedResponse, adminUser);

      expect(service.currentUser()).toEqual(adminUser);
      expect(service.isAdmin()).toBe(true);

      const next = vi.fn();

      service.getAccessToken().subscribe({ next });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );

      httpTesting.expectNone(() => true);
    });

    it('rejects explicit refresh when unauthenticated', () => {
      resolveAsUnauthenticated();

      const error = vi.fn();

      service.refreshAccessToken().subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTHENTICATION_REQUIRED',
        })
      );

      httpTesting.expectNone(() => true);
    });

    it('does not start explicit refresh before subscription', () => {
      completeLogin();

      const refresh$ = service.refreshAccessToken();

      httpTesting.expectNone(() => true);

      refresh$.subscribe();

      completeRefresh();
    });
  });

  // Keep refresh or identity lookup pending while callers subscribe or unsubscribe so request
  // counts expose duplicate renewal and premature cancellation.
  describe('single-flight refresh', () => {
    it('shares one refresh operation between concurrent callers', () => {
      completeLogin();

      const firstNext = vi.fn();
      const secondNext = vi.fn();

      service.refreshAccessToken().subscribe({
        next: firstNext,
      });

      service.refreshAccessToken().subscribe({
        next: secondNext,
      });

      completeRefresh();

      expect(firstNext).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );

      expect(secondNext).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );
    });

    it('joins an active refresh during current-user retrieval', () => {
      completeLogin();

      const firstNext = vi.fn();
      const secondNext = vi.fn();

      service.refreshAccessToken().subscribe({
        next: firstNext,
      });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        refreshedResponse
      );

      service.getAccessToken().subscribe({
        next: secondNext,
      });

      httpTesting.expectNone(`${baseUrl}/refresh`);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expect(firstNext).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );

      expect(secondNext).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );
    });

    it('shares a refresh failure between explicit refresh callers', () => {
      completeLogin();

      const firstError = vi.fn();
      const secondError = vi.fn();

      service.refreshAccessToken().subscribe({
        error: firstError,
      });

      service.refreshAccessToken().subscribe({
        error: secondError,
      });

      failRefreshTemporarily();

      expect(firstError).toHaveBeenCalledTimes(1);
      expect(secondError).toHaveBeenCalledTimes(1);

      expect(firstError.mock.calls[0][0]).toBe(
        secondError.mock.calls[0][0]
      );

      expect(service.isAuthenticated()).toBe(true);
    });

    it('continues refresh when every subscriber unsubscribes', () => {
      completeLogin();

      const first = service.refreshAccessToken().subscribe();
      const second = service.refreshAccessToken().subscribe();

      const refreshRequest = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      first.unsubscribe();
      second.unsubscribe();

      expect(refreshRequest.cancelled).toBe(false);

      refreshRequest.flush(refreshedResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      const next = vi.fn();

      service.getAccessToken().subscribe({ next });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );
    });

    it('permits a new refresh after the previous operation completes', () => {
      completeLogin();

      service.refreshAccessToken().subscribe();

      completeRefresh();

      const next = vi.fn();

      service.refreshAccessToken().subscribe({ next });

      completeRefresh({
        ...refreshedResponse,
        access_token: 'third-access-token',
      });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        'third-access-token'
      );
    });
  });

  // The old bearer remains a candidate for use only while valid. Delaying the failure across its
  // expiry boundary distinguishes these cases.
  describe('temporary refresh failures', () => {
    it('retains the existing session after a temporary refresh failure', () => {
      completeLogin();

      const error = vi.fn();

      service.refreshAccessToken().subscribe({ error });

      failRefreshTemporarily();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 503,
        })
      );

      expect(service.isAuthenticated()).toBe(true);
      expect(service.currentUser()).toEqual(studentUser);
    });

    it('falls back to the existing valid token when renewal fails', () => {
      completeLogin();

      setElapsedTime(3_540_000);

      const next = vi.fn();
      const error = vi.fn();

      service.getAccessToken().subscribe({
        next,
        error,
      });

      failRefreshTemporarily();

      expect(next).toHaveBeenCalledExactlyOnceWith(
        authResponse.access_token
      );

      expect(error).not.toHaveBeenCalled();
      expect(service.isAuthenticated()).toBe(true);
    });

    it('does not fall back to an expired token', () => {
      completeLogin();

      setElapsedTime(3_600_000);

      const next = vi.fn();
      const error = vi.fn();

      service.getAccessToken().subscribe({
        next,
        error,
      });

      failRefreshTemporarily();

      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 503,
        })
      );

      expectResolvedState('unavailable');
    });

    it('does not fall back when the old token expires during refresh', () => {
      completeLogin();

      setElapsedTime(3_599_999);

      const next = vi.fn();
      const error = vi.fn();

      service.getAccessToken().subscribe({
        next,
        error,
      });

      setElapsedTime(3_600_000);

      failRefreshTemporarily();

      expect(next).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(1);

      expectResolvedState('unavailable');
    });

    it('retains the old token when the refreshed response is malformed', () => {
      completeLogin();

      const error = vi.fn();

      service.refreshAccessToken().subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush({});

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'INVALID_AUTH_RESPONSE',
        })
      );

      expect(service.isAuthenticated()).toBe(true);

      const next = vi.fn();

      service.getAccessToken().subscribe({ next });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        authResponse.access_token
      );

      httpTesting.expectNone(`${baseUrl}/me`);
    });
  });

  describe('definitive refresh failures', () => {
    it.each([
      {
        status: 401,
        code: 'MISSING_REFRESH_TOKEN',
      },
      {
        status: 401,
        code: 'INVALID_REFRESH_TOKEN',
      },
      {
        status: 403,
        code: 'ACCOUNT_BANNED',
      },
      {
        status: 403,
        code: 'ACCOUNT_SUSPENDED',
      },
      {
        status: 403,
        code: 'ACCOUNT_VERIFICATION_REQUIRED',
      },
    ])(
      'clears the session after HTTP $status with $code',
      ({ status, code }) => {
        completeLogin();

        setElapsedTime(3_540_000);

        const next = vi.fn();
        const error = vi.fn();

        service.getAccessToken().subscribe({
          next,
          error,
        });

        httpTesting.expectOne(`${baseUrl}/refresh`).flush(
          {
            code,
            detail: 'Refresh failed',
          },
          {
            status,
            statusText: 'Error',
          }
        );

        expect(next).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledTimes(1);

        expectResolvedState('unauthenticated');

        httpTesting.expectNone(`${baseUrl}/me`);
      }
    );

    it('clears the session when current-user retrieval rejects the account', () => {
      completeLogin();

      const error = vi.fn();

      service.refreshAccessToken().subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        refreshedResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(
        {
          code: 'ACCOUNT_BANNED',
          detail: 'Account is banned',
        },
        {
          status: 403,
          statusText: 'Forbidden',
        }
      );

      expect(error).toHaveBeenCalledTimes(1);

      expectResolvedState('unauthenticated');
    });
  });

  // Advance the stubbed clock to either side of the stored deadline. The assertions observe
  // eligibility for new requests under the injected errors.
  describe('refresh cooldown', () => {
    it('blocks explicit refresh before the cooldown expires', () => {
      completeLogin();

      service.refreshAccessToken().subscribe({
        error: vi.fn(),
      });

      failRefreshTemporarily();

      setElapsedTime(29_999);

      const error = vi.fn();

      service.refreshAccessToken().subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'REFRESH_COOLDOWN_ACTIVE',
        })
      );

      httpTesting.expectNone(() => true);
    });

    it('permits refresh at the exact cooldown boundary', () => {
      completeLogin();

      service.refreshAccessToken().subscribe({
        error: vi.fn(),
      });

      failRefreshTemporarily();

      setElapsedTime(30_000);

      const next = vi.fn();

      service.refreshAccessToken().subscribe({ next });

      completeRefresh();

      expect(next).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );
    });

    it('returns a valid token during cooldown without another refresh', () => {
      completeLogin();

      setElapsedTime(3_540_000);

      service.getAccessToken().subscribe();

      failRefreshTemporarily();

      setElapsedTime(3_550_000);

      const next = vi.fn();

      service.getAccessToken().subscribe({ next });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        authResponse.access_token
      );

      httpTesting.expectNone(() => true);
    });

    it('rejects an expired token during cooldown', () => {
      completeLogin();

      setElapsedTime(3_590_000);

      service.refreshAccessToken().subscribe({
        error: vi.fn(),
      });

      failRefreshTemporarily();

      setElapsedTime(3_600_000);

      const error = vi.fn();

      service.getAccessToken().subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'REFRESH_COOLDOWN_ACTIVE',
        })
      );

      expectResolvedState('unavailable');

      httpTesting.expectNone(() => true);
    });

    it('prevents restoration from bypassing the refresh cooldown', () => {
      service.restoreSession().subscribe();

      failRefreshTemporarily();

      setElapsedTime(29_999);

      const error = vi.fn();

      service.restoreSession().subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'REFRESH_COOLDOWN_ACTIVE',
        })
      );

      expectResolvedState('unavailable');

      httpTesting.expectNone(() => true);

      setElapsedTime(30_000);

      service.restoreSession().subscribe();

      completeRefresh();

      expect(service.isAuthenticated()).toBe(true);
    });

    it.each([
      {
        retryAfter: '0',
        expectedDelay: 30_000,
      },
      {
        retryAfter: '15',
        expectedDelay: 30_000,
      },
      {
        retryAfter: '60',
        expectedDelay: 60_000,
      },
      {
        retryAfter: '120',
        expectedDelay: 120_000,
      },
      {
        retryAfter: 'invalid',
        expectedDelay: 30_000,
      },
    ])(
      'enforces a delay of $expectedDelay ms for Retry-After $retryAfter',
      ({ retryAfter, expectedDelay }) => {
        completeLogin();

        service.refreshAccessToken().subscribe({
          error: vi.fn(),
        });

        httpTesting.expectOne(`${baseUrl}/refresh`).flush(
          {
            code: 'AUTH_RATE_LIMITED',
            detail: 'Too many authentication requests',
          },
          {
            status: 429,
            statusText: 'Too Many Requests',
            headers: {
              'Retry-After': retryAfter,
            },
          }
        );

        setElapsedTime(expectedDelay - 1);

        const error = vi.fn();

        service.refreshAccessToken().subscribe({ error });

        expect(error).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            code: 'REFRESH_COOLDOWN_ACTIVE',
          })
        );

        httpTesting.expectNone(() => true);

        setElapsedTime(expectedDelay);

        service.refreshAccessToken().subscribe();

        completeRefresh();
      }
    );

    it('handles an extremely large Retry-After without overflow', () => {
      completeLogin();

      service.refreshAccessToken().subscribe({
        error: vi.fn(),
      });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        {
          code: 'AUTH_RATE_LIMITED',
          detail: 'Too many authentication requests',
        },
        {
          status: 429,
          statusText: 'Too Many Requests',
          headers: {
            'Retry-After': String(Number.MAX_SAFE_INTEGER),
          },
        }
      );

      setElapsedTime(86_400_000);

      const error = vi.fn();

      service.refreshAccessToken().subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'REFRESH_COOLDOWN_ACTIVE',
        })
      );

      expectResolvedState('unavailable');

      httpTesting.expectNone(() => true);
    });
  });

  describe('blocked refresh', () => {
    it('blocks further refresh attempts after an untrusted-origin response', () => {
      completeLogin();

      service.refreshAccessToken().subscribe({
        error: vi.fn(),
      });

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        {
          code: 'UNTRUSTED_ORIGIN',
          detail: 'Untrusted request origin',
        },
        {
          status: 403,
          statusText: 'Forbidden',
        }
      );

      setElapsedTime(120_000);

      const error = vi.fn();

      service.refreshAccessToken().subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'REFRESH_BLOCKED',
        })
      );

      expect(service.isAuthenticated()).toBe(true);

      httpTesting.expectNone(() => true);
    });

    it('resets the refresh block after successful interactive authentication', () => {
      service.restoreSession().subscribe();

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        {
          code: 'UNTRUSTED_ORIGIN',
          detail: 'Untrusted request origin',
        },
        {
          status: 403,
          statusText: 'Forbidden',
        }
      );

      expectResolvedState('unavailable');

      const error = vi.fn();

      service.restoreSession().subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'REFRESH_BLOCKED',
        })
      );

      httpTesting.expectNone(() => true);

      completeLogin();

      service.refreshAccessToken().subscribe();

      completeRefresh();

      expect(service.isAuthenticated()).toBe(true);
    });
  });

  describe('operation coordination', () => {
    it('rejects explicit refresh while login is in progress', () => {
      service.login(loginPayload).subscribe();

      const loginRequest = httpTesting.expectOne(
        `${baseUrl}/login`
      );

      const error = vi.fn();

      service.refreshAccessToken().subscribe({ error });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTH_OPERATION_IN_PROGRESS',
        })
      );

      httpTesting.expectNone(`${baseUrl}/refresh`);

      loginRequest.flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);
    });

    it('rejects verification while refresh is in progress', () => {
      completeLogin();

      service.refreshAccessToken().subscribe();

      const error = vi.fn();

      service.verifyEmail(verifyEmailPayload).subscribe({
        error,
      });

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTH_OPERATION_IN_PROGRESS',
        })
      );

      httpTesting.expectNone(`${baseUrl}/verify-email`);

      completeRefresh();
    });
  });
});
