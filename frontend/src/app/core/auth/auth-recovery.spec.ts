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
import { AuthPendingLogout } from './auth-pending-logout';
import { AuthService } from './auth.service';

describe('AuthService lifecycle recovery', () => {
  let service: AuthService;
  let httpTesting: HttpTestingController;
  let currentTime: number;
  let pendingLogout: boolean;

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

  const renewedResponse: AuthResponse = {
    ...authResponse,
    access_token: 'renewed-access-token',
  };

  const studentUser: CurrentUserResponse = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    email: 'student@tum.de',
    role: 'student',
    status: 'active',
    suspended_until: null,
  };

  function completeLogin(): void {
    service.login(loginPayload).subscribe();

    httpTesting.expectOne(`${baseUrl}/login`).flush(
      authResponse
    );

    httpTesting.expectOne(`${baseUrl}/me`).flush(
      studentUser
    );

    expect(service.isAuthenticated()).toBe(true);
  }

  function completeRefresh(): void {
    httpTesting.expectOne(`${baseUrl}/refresh`).flush(
      renewedResponse
    );

    httpTesting.expectOne(`${baseUrl}/me`).flush(
      studentUser
    );

    expect(service.isAuthenticated()).toBe(true);
  }

  function rejectRefresh(): void {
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

  beforeEach(() => {
    currentTime = initialTime;
    pendingLogout = false;

    vi.spyOn(Date, 'now').mockImplementation(
      () => currentTime
    );

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AuthPendingLogout,
          useValue: {
            isPending: () => pendingLogout,
            getMarker: () => pendingLogout ? 'true' : null,
            markPending: () => {
              pendingLogout = true;
            },
            clear: () => {
              pendingLogout = false;
            },
          },
        },
      ],
    });

    service = TestBed.inject(AuthService);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    try {
      httpTesting.verify();
    } finally {
      TestBed.resetTestingModule();
      vi.restoreAllMocks();
    }
  });

  describe('session state recovery', () => {
    it('restores an initializing session when online', () => {
      service.recoverSession(true).subscribe();

      completeRefresh();
    });

    it('does not restore an initializing session when offline', () => {
      service.recoverSession(false).subscribe();

      expect(service.state()).toEqual({
        status: 'initializing',
      });

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('does not restore an unauthenticated session', () => {
      service.restoreSession().subscribe();

      rejectRefresh();

      service.recoverSession(true).subscribe();

      expect(service.state()).toEqual({
        status: 'unauthenticated',
      });

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('does not renew a fresh access token', () => {
      completeLogin();

      service.recoverSession(true).subscribe();

      expect(service.isAuthenticated()).toBe(true);

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('renews an access token that has reached its refresh margin', () => {
      completeLogin();

      currentTime += 3540 * 1000;

      service.recoverSession(true).subscribe();

      completeRefresh();

      const next = vi.fn();

      service.getAccessToken().subscribe({ next });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        renewedResponse.access_token
      );
    });

    it('restores an expired session when online', () => {
      completeLogin();

      currentTime += 3600 * 1000;

      service.recoverSession(true).subscribe();

      expect(service.isAuthenticated()).toBe(false);

      completeRefresh();
    });

    it('marks an expired session unavailable when offline', () => {
      completeLogin();

      currentTime += 3600 * 1000;

      service.recoverSession(false).subscribe();

      expect(service.state()).toEqual({
        status: 'unavailable',
      });

      expect(service.currentUser()).toBeNull();

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('preserves a valid session when offline', () => {
      completeLogin();

      currentTime += 3540 * 1000;

      service.recoverSession(false).subscribe();

      expect(service.isAuthenticated()).toBe(true);

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });
  });

  describe('recovery restrictions', () => {
    it('respects the refresh cooldown after temporary failure', () => {
      service.restoreSession().subscribe();

      failRefreshTemporarily();

      expect(service.state()).toEqual({
        status: 'unavailable',
      });

      service.recoverSession(true).subscribe();

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('restores an unavailable session after the cooldown expires', () => {
      service.restoreSession().subscribe();

      failRefreshTemporarily();

      currentTime += 30 * 1000;

      service.recoverSession(true).subscribe();

      completeRefresh();
    });

    it('does not retry a blocked refresh', () => {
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

      currentTime += 120 * 1000;

      service.recoverSession(true).subscribe();

      expect(service.state()).toEqual({
        status: 'unavailable',
      });

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('does not start a competing operation during restoration', () => {
      service.restoreSession().subscribe();

      const request = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      service.recoverSession(true).subscribe();

      httpTesting.expectNone(`${baseUrl}/refresh`);

      request.flush(renewedResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(
        studentUser
      );

      expect(service.isAuthenticated()).toBe(true);
    });

    it('does not start a competing operation during login', () => {
      service.login(loginPayload).subscribe();

      service.recoverSession(true).subscribe();

      httpTesting.expectNone(`${baseUrl}/refresh`);

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(
        studentUser
      );

      expect(service.isAuthenticated()).toBe(true);
    });
  });

  describe('pending logout recovery', () => {
    it('prioritizes pending logout over session restoration', () => {
      pendingLogout = true;

      service.recoverSession(true).subscribe();

      httpTesting.expectNone(`${baseUrl}/refresh`);

      httpTesting.expectOne(`${baseUrl}/logout`).flush(
        null,
        {
          status: 204,
          statusText: 'No Content',
        }
      );

      expect(service.hasPendingLogout()).toBe(false);

      expect(service.state()).toEqual({
        status: 'unauthenticated',
      });
    });

    it('does not attempt pending logout cleanup when offline', () => {
      pendingLogout = true;

      service.recoverSession(false).subscribe();

      expect(service.hasPendingLogout()).toBe(true);

      expect(service.state()).toEqual({
        status: 'unauthenticated',
      });

      httpTesting.expectNone(`${baseUrl}/logout`);
      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('invalidates an authenticated session when logout is pending offline', () => {
      completeLogin();

      pendingLogout = true;

      service.recoverSession(false).subscribe();

      expect(service.isAuthenticated()).toBe(false);
      expect(service.currentUser()).toBeNull();
      expect(service.hasPendingLogout()).toBe(true);

      httpTesting.expectNone(`${baseUrl}/logout`);
      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('retains the pending marker when recovery cleanup fails', () => {
      pendingLogout = true;

      const error = vi.fn();

      service.recoverSession(true).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/logout`).flush(
        {},
        {
          status: 503,
          statusText: 'Service Unavailable',
        }
      );

      expect(error).toHaveBeenCalledTimes(1);
      expect(service.hasPendingLogout()).toBe(true);

      expect(service.state()).toEqual({
        status: 'unauthenticated',
      });

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });
  });
});
