/**
 * Exercises automatic token renewal, retry and expiry through fake timers and
 * Angular’s HTTP testing backend. Manual clock advancement gives deterministic
 * timer boundaries independently of browser scheduling.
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

import {
  AuthResponse,
  CurrentUserResponse,
  LoginRequest,
} from './auth.models';
import { AuthService } from './auth.service';

describe('AuthService automatic refresh scheduling', () => {
  let service: AuthService;
  let httpTesting: HttpTestingController;

  const baseUrl = '/api/v1/auth';
  const initialTime = Date.UTC(2026, 0, 1, 12, 0, 0);

  const loginPayload: LoginRequest = {
    email: 'student@tum.de',
    password: 'Password123',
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

  function completeLogin(
    response: AuthResponse = authResponse
  ): void {
    service.login(loginPayload).subscribe();

    httpTesting.expectOne(`${baseUrl}/login`).flush(response);
    httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);
  }

  function completeRefresh(
    response: AuthResponse = refreshedResponse
  ): void {
    httpTesting.expectOne(`${baseUrl}/refresh`).flush(response);
    httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);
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

  function expectUnavailable(): void {
    expect(service.state()).toEqual({
      status: 'unavailable',
    });

    expect(service.isAuthenticated()).toBe(false);
    expect(service.currentUser()).toBeNull();
    expect(service.isAdmin()).toBe(false);
  }

  // Pin the initial wall clock before injecting AuthService. Advance fake timers to trigger
  // scheduled callbacks and flush HTTP separately to control their completion.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(initialTime);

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
      try {
        TestBed.resetTestingModule();
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
        vi.restoreAllMocks();
      }
    }
  });

  describe('automatic renewal', () => {
    it('does not schedule renewal before authentication', () => {
      vi.advanceTimersByTime(7_200_000);

      httpTesting.expectNone(() => true);

      expect(service.isInitializing()).toBe(true);
    });

    it('automatically refreshes at the normal refresh boundary', () => {
      completeLogin();

      vi.advanceTimersByTime(3_539_999);

      httpTesting.expectNone(`${baseUrl}/refresh`);

      vi.advanceTimersByTime(1);

      completeRefresh();

      expect(service.isAuthenticated()).toBe(true);

      const next = vi.fn();

      service.getAccessToken().subscribe({ next });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );
    });

    it('schedules automatic renewal after session restoration', () => {
      service.restoreSession().subscribe();

      completeRefresh(authResponse);

      vi.advanceTimersByTime(3_540_000);

      completeRefresh();

      expect(service.isAuthenticated()).toBe(true);
    });

    it('uses the proportional refresh margin for short-lived tokens', () => {
      completeLogin({
        ...authResponse,
        expires_in: 10,
      });

      vi.advanceTimersByTime(8999);

      httpTesting.expectNone(`${baseUrl}/refresh`);

      vi.advanceTimersByTime(1);

      completeRefresh();

      expect(service.isAuthenticated()).toBe(true);
    });

    it('schedules another automatic renewal after successful refresh', () => {
      completeLogin();

      vi.advanceTimersByTime(3_540_000);

      completeRefresh();

      vi.advanceTimersByTime(3_539_999);

      httpTesting.expectNone(`${baseUrl}/refresh`);

      vi.advanceTimersByTime(1);

      completeRefresh({
        ...refreshedResponse,
        access_token: 'third-access-token',
      });

      const next = vi.fn();

      service.getAccessToken().subscribe({ next });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        'third-access-token'
      );
    });

    it('replaces the previous timers after explicit refresh', () => {
      completeLogin();

      vi.advanceTimersByTime(1_800_000);

      service.refreshAccessToken().subscribe();

      completeRefresh();

      vi.advanceTimersByTime(1_800_000);

      httpTesting.expectNone(`${baseUrl}/refresh`);

      expect(service.isAuthenticated()).toBe(true);

      vi.advanceTimersByTime(1_740_000);

      completeRefresh();

      expect(service.isAuthenticated()).toBe(true);
    });

    it('does not initiate another automatic refresh during explicit renewal', () => {
      completeLogin();

      vi.advanceTimersByTime(3_539_000);

      service.refreshAccessToken().subscribe();

      const refreshRequest = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      vi.advanceTimersByTime(1000);

      httpTesting.expectNone(`${baseUrl}/refresh`);

      refreshRequest.flush(refreshedResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expect(service.isAuthenticated()).toBe(true);
    });
  });

  // Inject failures while the refresh and expiry deadlines compete. A held request can cross the
  // expiry deadline before the replacement arrives.
  describe('automatic retry and expiration', () => {
    it('retries automatic renewal after the default cooldown', () => {
      completeLogin();

      vi.advanceTimersByTime(3_540_000);

      failRefreshTemporarily();

      expect(service.isAuthenticated()).toBe(true);

      vi.advanceTimersByTime(29_999);

      httpTesting.expectNone(`${baseUrl}/refresh`);

      vi.advanceTimersByTime(1);

      completeRefresh();

      expect(service.isAuthenticated()).toBe(true);
    });

    it('honors a Retry-After delay during automatic renewal', () => {
      completeLogin();

      vi.advanceTimersByTime(3_540_000);

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        {
          code: 'AUTH_RATE_LIMITED',
          detail: 'Too many authentication requests',
        },
        {
          status: 429,
          statusText: 'Too Many Requests',
          headers: {
            'Retry-After': '45',
          },
        }
      );

      vi.advanceTimersByTime(44_999);

      httpTesting.expectNone(`${baseUrl}/refresh`);

      vi.advanceTimersByTime(1);

      completeRefresh();

      expect(service.isAuthenticated()).toBe(true);
    });

    it('expires the session when cooldown extends beyond token expiration', () => {
      completeLogin();

      vi.advanceTimersByTime(3_540_000);

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        {
          code: 'AUTH_RATE_LIMITED',
          detail: 'Too many authentication requests',
        },
        {
          status: 429,
          statusText: 'Too Many Requests',
          headers: {
            'Retry-After': '120',
          },
        }
      );

      vi.advanceTimersByTime(59_999);

      expect(service.isAuthenticated()).toBe(true);

      httpTesting.expectNone(`${baseUrl}/refresh`);

      vi.advanceTimersByTime(1);

      expectUnavailable();

      vi.advanceTimersByTime(120_000);

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('expires the session after repeated temporary refresh failures', () => {
      completeLogin();

      vi.advanceTimersByTime(3_540_000);

      failRefreshTemporarily();

      vi.advanceTimersByTime(30_000);

      failRefreshTemporarily();

      expect(service.isAuthenticated()).toBe(true);

      vi.advanceTimersByTime(30_000);

      expectUnavailable();

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('allows an active refresh to finish after the old token expires', () => {
      completeLogin();

      vi.advanceTimersByTime(3_599_000 - 60_000);

      service.refreshAccessToken().subscribe();

      const refreshRequest = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      // Keep the HTTP response delay below the API timeout.
      // Complete the first refresh with a short-lived token.
      refreshRequest.flush({
        ...refreshedResponse,
        expires_in: 10,
      });

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      vi.advanceTimersByTime(9000);

      const automaticRefresh = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      vi.advanceTimersByTime(1000);

      expectUnavailable();
      expect(automaticRefresh.cancelled).toBe(false);

      automaticRefresh.flush(refreshedResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expect(service.isAuthenticated()).toBe(true);
    });

    it('stops automatic renewal after a definitive refresh failure', () => {
      completeLogin();

      vi.advanceTimersByTime(3_540_000);

      httpTesting.expectOne(`${baseUrl}/refresh`).flush(
        {
          code: 'INVALID_REFRESH_TOKEN',
          detail: 'Invalid or expired refresh token',
        },
        {
          status: 401,
          statusText: 'Unauthorized',
        }
      );

      expect(service.state()).toEqual({
        status: 'unauthenticated',
      });

      vi.advanceTimersByTime(7_200_000);

      httpTesting.expectNone(() => true);

      expect(service.isAuthenticated()).toBe(false);
    });

    it('retains expiration scheduling when automatic refresh is blocked', () => {
      completeLogin();

      vi.advanceTimersByTime(3_540_000);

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

      expect(service.isAuthenticated()).toBe(true);

      vi.advanceTimersByTime(30_000);

      httpTesting.expectNone(`${baseUrl}/refresh`);

      vi.advanceTimersByTime(30_000);

      expectUnavailable();

      vi.advanceTimersByTime(120_000);

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });
  });

  // Large delays and short remaining lifetimes exercise timer limits. Advancing after teardown
  // makes stray scheduled refreshes observable.
  describe('timer boundaries and cleanup', () => {
    it('avoids immediate renewal loops for nearly expired new tokens', () => {
      service.login(loginPayload).subscribe();

      vi.advanceTimersByTime(9500);

      httpTesting.expectOne(`${baseUrl}/login`).flush({
        ...authResponse,
        expires_in: 10,
      });

      httpTesting.expectOne(`${baseUrl}/me`).flush(studentUser);

      expect(service.isAuthenticated()).toBe(true);

      httpTesting.expectNone(`${baseUrl}/refresh`);

      vi.advanceTimersByTime(499);

      expect(service.isAuthenticated()).toBe(true);

      vi.advanceTimersByTime(1);

      expectUnavailable();

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('handles token lifetimes exceeding the maximum timer delay', () => {
      completeLogin({
        ...authResponse,
        expires_in: 3_000_000,
      });

      vi.advanceTimersByTime(2_147_483_647);

      expect(service.isAuthenticated()).toBe(true);

      httpTesting.expectNone(`${baseUrl}/refresh`);

      vi.advanceTimersByTime(852_456_352);

      httpTesting.expectNone(`${baseUrl}/refresh`);

      vi.advanceTimersByTime(1);

      completeRefresh();

      expect(service.isAuthenticated()).toBe(true);
    });

    it('cancels scheduled session timers when the service is destroyed', () => {
      completeLogin();

      const clearTimeoutSpy = vi.spyOn(
        globalThis,
        'clearTimeout'
      );

      TestBed.resetTestingModule();

      expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThanOrEqual(
        2
      );

      vi.advanceTimersByTime(7_200_000);

      httpTesting.expectNone(() => true);
    });
  });
});
