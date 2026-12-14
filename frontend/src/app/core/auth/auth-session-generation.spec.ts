/**
 * Exercises session generation and stale-response handling across AuthService,
 * the interceptor and Angular HttpClient. The HTTP testing backend controls
 * when responses arrive relative to account changes.
 */
import {
  HttpClient,
  provideHttpClient,
  withInterceptors,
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

import { authInterceptor } from './auth.interceptor';
import {
  AuthResponse,
  CurrentUserResponse,
  LoginRequest,
} from './auth.models';
import { AuthPendingLogout } from './auth-pending-logout';
import { AuthService } from './auth.service';

describe('Authentication session generation', () => {
  let http: HttpClient;
  let httpTesting: HttpTestingController;
  let authService: AuthService;

  const authUrl = '/api/v1/auth';
  const protectedUrl = '/api/v1/profiles/me';

  const initialTime = Date.UTC(2026, 0, 1, 12, 0, 0);

  const firstUser: CurrentUserResponse = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    email: 'student@tum.de',
    role: 'student',
    status: 'active',
    suspended_until: null,
  };

  const secondUser: CurrentUserResponse = {
    ...firstUser,
    id: '550e8400-e29b-41d4-a716-446655440001',
    email: 'another@tum.de',
  };

  const originalResponse: AuthResponse = {
    access_token: 'original-access-token',
    expires_in: 3600,
    token_type: 'bearer',
  };

  const replacementResponse: AuthResponse = {
    ...originalResponse,
    access_token: 'replacement-access-token',
  };

  const loginPayload: LoginRequest = {
    email: firstUser.email,
    password: 'Password123',
  };

  function completeLogin(
    user: CurrentUserResponse = firstUser,
    response: AuthResponse = originalResponse
  ): void {
    authService.login({
      ...loginPayload,
      email: user.email,
    }).subscribe();

    httpTesting.expectOne(
      `${authUrl}/login`
    ).flush(response);

    httpTesting.expectOne(
      `${authUrl}/me`
    ).flush(user);
  }

  function completeRefresh(
    user: CurrentUserResponse = firstUser,
    response: AuthResponse = replacementResponse
  ): void {
    httpTesting.expectOne(
      `${authUrl}/refresh`
    ).flush(response);

    httpTesting.expectOne(
      `${authUrl}/me`
    ).flush(user);
  }

  function terminateSession(): void {
    authService.refreshAccessToken().subscribe({
      error: vi.fn(),
    });

    httpTesting.expectOne(`${authUrl}/refresh`).flush(
      {
        code: 'INVALID_REFRESH_TOKEN',
        detail: 'Invalid or expired refresh token',
      },
      {
        status: 401,
        statusText: 'Unauthorized',
      }
    );

    expect(authService.state()).toEqual({
      status: 'unauthenticated',
    });
  }

  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(initialTime);

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(
          withInterceptors([authInterceptor])
        ),
        provideHttpClientTesting(),
      ],
    });

    http = TestBed.inject(HttpClient);
    httpTesting = TestBed.inject(HttpTestingController);
    authService = TestBed.inject(AuthService);
  });

  afterEach(() => {
    try {
      httpTesting.verify();
    } finally {
      vi.restoreAllMocks();
    }
  });

  describe('generation lifecycle', () => {
    it('starts with generation zero', () => {
      expect(authService.sessionGeneration).toBe(0);
    });

    it('preserves the generation during initial restoration', () => {
      const generation = authService.sessionGeneration;

      authService.restoreSession().subscribe();

      completeRefresh(firstUser, originalResponse);

      expect(authService.isAuthenticated()).toBe(true);

      expect(authService.sessionGeneration).toBe(
        generation
      );
    });

    it('increments the generation when interactive login begins', () => {
      const generation = authService.sessionGeneration;

      authService.login(loginPayload).subscribe();

      expect(authService.sessionGeneration).toBe(
        generation + 1
      );

      httpTesting.expectOne(
        `${authUrl}/login`
      ).flush(originalResponse);

      httpTesting.expectOne(
        `${authUrl}/me`
      ).flush(firstUser);

      expect(authService.sessionGeneration).toBe(
        generation + 1
      );
    });

    it('increments the generation when email verification begins', () => {
      const generation = authService.sessionGeneration;

      authService.verifyEmail({
        email: firstUser.email,
        code: '012345',
      }).subscribe();

      expect(authService.sessionGeneration).toBe(
        generation + 1
      );

      httpTesting.expectOne(
        `${authUrl}/verify-email`
      ).flush(originalResponse);

      httpTesting.expectOne(
        `${authUrl}/me`
      ).flush(firstUser);

      expect(authService.isAuthenticated()).toBe(true);

      expect(authService.sessionGeneration).toBe(
        generation + 1
      );
    });

    it('does not increment the generation for an unsubscribed login observable', () => {
      const generation = authService.sessionGeneration;

      authService.login(loginPayload);

      expect(authService.sessionGeneration).toBe(
        generation
      );

      httpTesting.expectNone(`${authUrl}/login`);
    });

    it('preserves the generation during ordinary renewal', () => {
      completeLogin();

      const generation = authService.sessionGeneration;

      authService.refreshAccessToken().subscribe();

      completeRefresh();

      expect(authService.sessionGeneration).toBe(
        generation
      );

      expect(authService.currentUser()).toEqual(
        firstUser
      );
    });

    it('preserves the generation after temporary renewal failure', () => {
      completeLogin();

      const generation = authService.sessionGeneration;

      authService.refreshAccessToken().subscribe({
        error: vi.fn(),
      });

      httpTesting.expectOne(`${authUrl}/refresh`).flush(
        {
          code: 'AUTH_SERVICE_UNAVAILABLE',
          detail: 'Authentication service unavailable',
        },
        {
          status: 503,
          statusText: 'Service Unavailable',
        }
      );

      expect(authService.sessionGeneration).toBe(
        generation
      );

      expect(authService.isAuthenticated()).toBe(true);
    });

    it('preserves the generation when a token is rejected', () => {
      completeLogin();

      const generation = authService.sessionGeneration;

      authService.invalidateRejectedAccessToken(
        originalResponse.access_token
      );

      expect(authService.sessionGeneration).toBe(
        generation
      );

      expect(authService.state()).toEqual({
        status: 'unavailable',
      });
    });

    it('increments the generation after definitive session termination', () => {
      completeLogin();

      const generation = authService.sessionGeneration;

      terminateSession();

      expect(authService.sessionGeneration).toBe(
        generation + 1
      );
    });

    it('increments the generation when renewal discovers a different account', () => {
      completeLogin();

      const generation = authService.sessionGeneration;

      authService.refreshAccessToken().subscribe();

      completeRefresh(secondUser);

      expect(authService.sessionGeneration).toBe(
        generation + 1
      );

      expect(authService.currentUser()).toEqual(
        secondUser
      );
    });
  });

  describe('generation assertions', () => {
    it('accepts the current generation', () => {
      expect(() => {
        authService.assertSessionGeneration(
          authService.sessionGeneration
        );
      }).not.toThrow();
    });

    it('rejects a superseded generation', () => {
      const generation = authService.sessionGeneration;

      completeLogin();

      expect(() => {
        authService.assertSessionGeneration(generation);
      }).toThrow('SESSION_SUPERSEDED');
    });
  });

  // Capture requests under the original generation, then complete them after renewal, termination
  // or replacement. This separates bearer rotation from ownership changes and exercises both
  // dispatch and response checks.
  describe('protected requests across session boundaries', () => {
    it('allows protected requests to complete after ordinary renewal', () => {
      completeLogin();

      const next = vi.fn();
      const error = vi.fn();

      http.get(protectedUrl).subscribe({
        next,
        error,
      });

      const pendingRequest = httpTesting.expectOne(
        protectedUrl
      );

      authService.refreshAccessToken().subscribe();

      completeRefresh();

      const response = {
        id: firstUser.id,
      };

      pendingRequest.flush(response);

      expect(next).toHaveBeenCalledExactlyOnceWith(
        response
      );

      expect(error).not.toHaveBeenCalled();
    });

    it('rejects a successful response after session termination', () => {
      completeLogin();

      const next = vi.fn();
      const error = vi.fn();

      http.get(protectedUrl).subscribe({
        next,
        error,
      });

      const pendingRequest = httpTesting.expectOne(
        protectedUrl
      );

      terminateSession();

      pendingRequest.flush({
        id: firstUser.id,
      });

      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'SESSION_SUPERSEDED',
        })
      );
    });

    it('rejects a successful response after account replacement', () => {
      completeLogin();

      const next = vi.fn();
      const error = vi.fn();

      http.get(protectedUrl).subscribe({
        next,
        error,
      });

      const pendingRequest = httpTesting.expectOne(
        protectedUrl
      );

      authService.refreshAccessToken().subscribe();

      completeRefresh(secondUser);

      pendingRequest.flush({
        id: firstUser.id,
      });

      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'SESSION_SUPERSEDED',
        })
      );

      expect(authService.currentUser()).toEqual(
        secondUser
      );
    });

    it('does not retry a delayed 401 under a newly authenticated account', () => {
      completeLogin();

      const next = vi.fn();
      const error = vi.fn();

      http.patch(protectedUrl, {
        bio: 'First user profile update',
      }).subscribe({
        next,
        error,
      });

      const pendingRequest = httpTesting.expectOne(
        protectedUrl
      );

      terminateSession();

      completeLogin(
        secondUser,
        replacementResponse
      );

      pendingRequest.flush(
        {
          code: 'INVALID_ACCESS_TOKEN',
          detail: 'Invalid or expired access token',
        },
        {
          status: 401,
          statusText: 'Unauthorized',
        }
      );

      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'SESSION_SUPERSEDED',
        })
      );

      expect(authService.currentUser()).toEqual(
        secondUser
      );

      httpTesting.expectNone(protectedUrl);
      httpTesting.expectNone(`${authUrl}/refresh`);
    });

    it('does not send a waiting protected request under a different account', () => {
      completeLogin();

      vi.mocked(Date.now).mockReturnValue(
        initialTime + 3_540_000
      );

      const next = vi.fn();
      const error = vi.fn();

      http.get(protectedUrl).subscribe({
        next,
        error,
      });

      httpTesting.expectNone(protectedUrl);

      completeRefresh(secondUser);

      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'SESSION_SUPERSEDED',
        })
      );

      expect(authService.currentUser()).toEqual(
        secondUser
      );

      httpTesting.expectNone(protectedUrl);
    });

    it('does not retry a rejected request when recovery discovers another account', () => {
      completeLogin();

      const next = vi.fn();
      const error = vi.fn();

      http.get(protectedUrl).subscribe({
        next,
        error,
      });

      httpTesting.expectOne(protectedUrl).flush(
        {
          code: 'INVALID_ACCESS_TOKEN',
          detail: 'Invalid or expired access token',
        },
        {
          status: 401,
          statusText: 'Unauthorized',
        }
      );

      completeRefresh(secondUser);

      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'SESSION_SUPERSEDED',
        })
      );

      expect(authService.currentUser()).toEqual(
        secondUser
      );

      httpTesting.expectNone(protectedUrl);
    });
  });

  describe('service destruction', () => {
    it('invalidates the generation when the service is destroyed', () => {
      const generation = authService.sessionGeneration;

      TestBed.resetTestingModule();

      expect(() => {
        authService.assertSessionGeneration(generation);
      }).toThrow('SESSION_SUPERSEDED');
    });

    it('does not establish a session from a response received after destruction', () => {
      const next = vi.fn();
      const error = vi.fn();

      authService.login(loginPayload).subscribe({
        next,
        error,
      });

      httpTesting.expectOne(
        `${authUrl}/login`
      ).flush(originalResponse);

      const pendingRequest = httpTesting.expectOne(
        `${authUrl}/me`
      );

      TestBed.resetTestingModule();

      pendingRequest.flush(firstUser);

      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'SESSION_SUPERSEDED',
        })
      );

      expect(authService.isAuthenticated()).toBe(false);
    });
  });

  // Deliver an obsolete restriction after replacement to check which session may be invalidated.
  // Pending logout also gates use of otherwise current credentials.
  describe('restriction and pending logout boundaries', () => {
    it('does not invalidate a newer session for an obsolete restriction', () => {
      completeLogin();
      const error = vi.fn();
      http.get(protectedUrl).subscribe({ error });
      const request = httpTesting.expectOne(protectedUrl);
      terminateSession();
      completeLogin(secondUser, replacementResponse);
      request.flush({ code: 'ACCOUNT_BANNED', detail: 'Banned' }, {
        status: 403,
        statusText: 'Forbidden',
      });
      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ code: 'SESSION_SUPERSEDED' })
      );
      expect(authService.currentUser()).toEqual(secondUser);
      httpTesting.expectNone(`${authUrl}/refresh`);
    });

    it.each([200, 401])('rejects a pending-logout response with status %s', (status) => {
      completeLogin();
      const next = vi.fn();
      const error = vi.fn();
      http.get(protectedUrl).subscribe({ next, error });
      const request = httpTesting.expectOne(protectedUrl);
      const pending = TestBed.inject(AuthPendingLogout);
      vi.spyOn(pending, 'isPending').mockReturnValue(true);
      if (status === 200) {
        request.flush({ id: firstUser.id });
      } else {
        request.flush({ code: 'INVALID_ACCESS_TOKEN', detail: 'Expired' }, {
          status: 401,
          statusText: 'Unauthorized',
        });
      }
      expect(next).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ code: 'AUTHENTICATION_REQUIRED' })
      );
      expect(authService.state()).toEqual({ status: 'unauthenticated' });
      httpTesting.expectNone(`${authUrl}/refresh`);
      httpTesting.expectNone(protectedUrl);
    });
  });
});
