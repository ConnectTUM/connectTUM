/**
 * Exercises the real interceptor with AuthService and Angular’s HTTP testing
 * backend. Assertions cover the client API boundary, credential modes, request
 * replay and account restriction handling with synthetic responses.
 */
import {
  HttpClient,
  HttpContext,
  HttpHeaders,
  HttpParams,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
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
import { authInterceptor } from './auth.interceptor';
import {
  AuthResponse,
  CurrentUserResponse,
  LoginRequest,
} from './auth.models';
import { AuthService } from './auth.service';

describe('Authentication interceptor integration', () => {
  let http: HttpClient;
  let httpTesting: HttpTestingController;
  let authService: AuthService;

  const authUrl = '/api/v1/auth';
  const protectedUrl = '/api/v1/profiles/me';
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
    access_token: 'replacement-access-token',
  };

  const studentUser: CurrentUserResponse = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    email: 'student@tum.de',
    role: 'student',
    status: 'active',
    suspended_until: null,
  };

  const protectedResponse = {
    id: studentUser.id,
    first_name: 'Test',
    last_name: 'Student',
  };

  function completeLogin(): void {
    authService.login(loginPayload).subscribe();

    const loginRequest = httpTesting.expectOne(
      `${authUrl}/login`
    );

    expect(
      loginRequest.request.headers.has('Authorization')
    ).toBe(false);

    loginRequest.flush(authResponse);

    const meRequest = httpTesting.expectOne(
      `${authUrl}/me`
    );

    expectBearer(meRequest, authResponse.access_token);

    meRequest.flush(studentUser);

    expect(authService.isAuthenticated()).toBe(true);
  }

  function completeRefresh(
    response: AuthResponse = refreshedResponse
  ): void {
    const refreshRequest = httpTesting.expectOne(
      `${authUrl}/refresh`
    );

    expect(refreshRequest.request.method).toBe('POST');

    expect(
      refreshRequest.request.headers.has('Authorization')
    ).toBe(false);

    refreshRequest.flush(response);

    const meRequest = httpTesting.expectOne(
      `${authUrl}/me`
    );

    expectBearer(meRequest, response.access_token);

    meRequest.flush(studentUser);
  }

  function expectBearer(
    request: TestRequest,
    token: string
  ): void {
    expect(
      request.request.headers.get('Authorization')
    ).toBe(`Bearer ${token}`);
  }

  function rejectAccessToken(
    request: TestRequest
  ): void {
    request.flush(
      {
        code: 'INVALID_ACCESS_TOKEN',
        detail: 'Invalid or expired access token',
      },
      {
        status: 401,
        statusText: 'Unauthorized',
      }
    );
  }

  function failRefreshTemporarily(): void {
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
  }

  function expectUnavailable(): void {
    expect(authService.state()).toEqual({
      status: 'unavailable',
    });

    expect(authService.isAuthenticated()).toBe(false);
    expect(authService.currentUser()).toBeNull();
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

  // The URL variants probe the supplied and normalized API boundaries before the interceptor
  // obtains credentials.
  describe('request scope', () => {
    it.each([
      '/i18n/en.json',
      '/i18n/de.json',
      '/assets/logo.svg',
      '/api/v10/groups',
      '/api/v1-other/groups',
      'https://external.example/api/v1/groups',
      '//external.example/api/v1/groups',
    ])(
      'does not attach authentication to %s',
      (url) => {
        completeLogin();

        http.get(url).subscribe();

        const request = httpTesting.expectOne(url);

        expect(
          request.request.headers.has('Authorization')
        ).toBe(false);

        request.flush({});

        httpTesting.expectNone(`${authUrl}/refresh`);
      }
    );

    it.each([
      '/api/v1',
      '/api/v1?limit=20',
      '/api/v1/groups',
      '/api/v1/groups?limit=20',
    ])(
      'attaches authentication to %s',
      (url) => {
        completeLogin();

        http.get(url).subscribe();

        const request = httpTesting.expectOne(url);

        expectBearer(request, authResponse.access_token);

        request.flush({});
      }
    );

    it.each([
      '/api/v1/../other',
      '/api/v1/../../assets/logo.svg',
      '/api/v1/%2e%2e/other',
      '/api/v1/%2E%2E/other',
      '/api/v1/groups/../../other',
      '/api/v1/..\\other',
    ])(
      'does not attach authentication when %s normalizes outside the API',
      (url) => {
        completeLogin();

        http.get(url).subscribe();

        const request = httpTesting.expectOne(url);

        expect(
          request.request.headers.has('Authorization')
        ).toBe(false);

        request.flush({});

        httpTesting.expectNone(`${authUrl}/refresh`);
      }
    );

    it('attaches authentication when normalization remains within the API', () => {
      completeLogin();

      const url = '/api/v1/groups/../profiles/me';

      http.get(url).subscribe();

      const request = httpTesting.expectOne(url);

      expectBearer(request, authResponse.access_token);

      request.flush(protectedResponse);
    });

    it('does not restore a session for translation requests', () => {
      http.get('/i18n/en.json').subscribe();

      httpTesting.expectOne('/i18n/en.json').flush({});

      httpTesting.expectNone(`${authUrl}/refresh`);

      expect(authService.isInitializing()).toBe(true);
    });
  });

  describe('authentication modes', () => {
    it('does not attach a token in none mode', () => {
      completeLogin();

      http.get(protectedUrl, {
        context: new HttpContext().set(AUTH_MODE, 'none'),
      }).subscribe();

      const request = httpTesting.expectOne(protectedUrl);

      expect(
        request.request.headers.has('Authorization')
      ).toBe(false);

      request.flush(protectedResponse);
    });

    it('preserves explicit authorization in none mode', () => {
      http.get(protectedUrl, {
        context: new HttpContext().set(AUTH_MODE, 'none'),
        headers: new HttpHeaders({
          Authorization: 'Bearer explicit-token',
        }),
      }).subscribe();

      const request = httpTesting.expectOne(protectedUrl);

      expectBearer(request, 'explicit-token');

      request.flush(protectedResponse);

      httpTesting.expectNone(`${authUrl}/refresh`);
    });

    it('preserves explicit authorization in session mode', () => {
      completeLogin();

      http.get(`${authUrl}/me`, {
        context: new HttpContext().set(AUTH_MODE, 'session'),
        headers: new HttpHeaders({
          Authorization: 'Bearer candidate-token',
        }),
      }).subscribe();

      const request = httpTesting.expectOne(
        `${authUrl}/me`
      );

      expectBearer(request, 'candidate-token');

      request.flush(studentUser);
    });

    it('does not obtain a token for session mode without authorization', () => {
      http.post(`${authUrl}/logout`, null, {
        context: new HttpContext().set(AUTH_MODE, 'session'),
      }).subscribe();

      const request = httpTesting.expectOne(
        `${authUrl}/logout`
      );

      expect(
        request.request.headers.has('Authorization')
      ).toBe(false);

      request.flush(null, {
        status: 204,
        statusText: 'No Content',
      });

      httpTesting.expectNone(`${authUrl}/refresh`);
    });

    it('replaces explicit authorization in required mode', () => {
      completeLogin();

      http.get(protectedUrl, {
        headers: new HttpHeaders({
          Authorization: 'Bearer stale-token',
        }),
      }).subscribe();

      const request = httpTesting.expectOne(protectedUrl);

      expectBearer(request, authResponse.access_token);

      request.flush(protectedResponse);
    });

    it.each(['none', 'session'] as const)(
      'does not retry rejected requests in %s mode',
      (mode) => {
        completeLogin();

        const error = vi.fn();

        http.get(protectedUrl, {
          context: new HttpContext().set(AUTH_MODE, mode),
        }).subscribe({ error });

        rejectAccessToken(
          httpTesting.expectOne(protectedUrl)
        );

        expect(error).toHaveBeenCalledTimes(1);

        httpTesting.expectNone(`${authUrl}/refresh`);
        httpTesting.expectNone(protectedUrl);

        expect(authService.isAuthenticated()).toBe(true);
      }
    );
  });

  describe('protected requests', () => {
    it('attaches a bearer token and returns the backend response', () => {
      completeLogin();

      const next = vi.fn();

      http.get(protectedUrl).subscribe({ next });

      const request = httpTesting.expectOne(protectedUrl);

      expectBearer(request, authResponse.access_token);

      request.flush(protectedResponse);

      expect(next).toHaveBeenCalledExactlyOnceWith(
        protectedResponse
      );
    });

    it('preserves request method, body, parameters and headers', () => {
      completeLogin();

      const body = {
        bio: 'Computer science student',
      };

      http.patch(protectedUrl, body, {
        params: new HttpParams().set('example', 'value'),
        headers: new HttpHeaders({
          'X-Custom-Header': 'custom-value',
        }),
      }).subscribe();

      const request = httpTesting.expectOne(
        `${protectedUrl}?example=value`
      );

      expect(request.request.method).toBe('PATCH');
      expect(request.request.body).toEqual(body);

      expect(
        request.request.params.get('example')
      ).toBe('value');

      expect(
        request.request.headers.get('X-Custom-Header')
      ).toBe('custom-value');

      expectBearer(request, authResponse.access_token);

      request.flush(protectedResponse);
    });

    it('waits for session restoration before sending a protected request', () => {
      const next = vi.fn();

      authService.restoreSession().subscribe();

      http.get(protectedUrl).subscribe({ next });

      httpTesting.expectNone(protectedUrl);

      completeRefresh();

      const request = httpTesting.expectOne(protectedUrl);

      expectBearer(
        request,
        refreshedResponse.access_token
      );

      request.flush(protectedResponse);

      expect(next).toHaveBeenCalledExactlyOnceWith(
        protectedResponse
      );
    });

    it('does not send protected requests when no session exists', () => {
      const error = vi.fn();

      http.get(protectedUrl).subscribe({ error });

      httpTesting.expectOne(`${authUrl}/refresh`).flush(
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

      httpTesting.expectNone(protectedUrl);
    });

    it('renews a token that has reached its refresh boundary', () => {
      completeLogin();

      vi.mocked(Date.now).mockReturnValue(
        initialTime + 3_540_000
      );

      http.get(protectedUrl).subscribe();

      httpTesting.expectNone(protectedUrl);

      completeRefresh();

      const request = httpTesting.expectOne(protectedUrl);

      expectBearer(
        request,
        refreshedResponse.access_token
      );

      request.flush(protectedResponse);
    });
  });

  // A synthetic invalid-token response starts recovery. The captured retry can be compared with
  // the original request to check that replay changes the bearer while preserving caller data.
  describe('reactive renewal', () => {
    it('recovers from an invalid access token and retries once', () => {
      completeLogin();

      const next = vi.fn();
      const error = vi.fn();

      http.get(protectedUrl).subscribe({
        next,
        error,
      });

      const originalRequest = httpTesting.expectOne(
        protectedUrl
      );

      expectBearer(
        originalRequest,
        authResponse.access_token
      );

      rejectAccessToken(originalRequest);

      httpTesting.expectNone(protectedUrl);

      completeRefresh();

      const retryRequest = httpTesting.expectOne(
        protectedUrl
      );

      expectBearer(
        retryRequest,
        refreshedResponse.access_token
      );

      retryRequest.flush(protectedResponse);

      expect(next).toHaveBeenCalledExactlyOnceWith(
        protectedResponse
      );

      expect(error).not.toHaveBeenCalled();

      httpTesting.expectNone(`${authUrl}/refresh`);
    });

    it('preserves the original request properties when retrying', () => {
      completeLogin();

      const body = {
        bio: 'Updated profile',
      };

      http.patch(protectedUrl, body, {
        params: new HttpParams().set('example', 'value'),
        headers: new HttpHeaders({
          'X-Custom-Header': 'custom-value',
        }),
      }).subscribe();

      const url = `${protectedUrl}?example=value`;

      rejectAccessToken(
        httpTesting.expectOne(url)
      );

      completeRefresh();

      const retryRequest = httpTesting.expectOne(url);

      expect(retryRequest.request.method).toBe('PATCH');
      expect(retryRequest.request.body).toEqual(body);

      expect(
        retryRequest.request.params.get('example')
      ).toBe('value');

      expect(
        retryRequest.request.headers.get('X-Custom-Header')
      ).toBe('custom-value');

      expectBearer(
        retryRequest,
        refreshedResponse.access_token
      );

      retryRequest.flush(protectedResponse);
    });

    it('invalidates a rejected replacement token without retrying again', () => {
      completeLogin();

      const next = vi.fn();
      const error = vi.fn();

      http.get(protectedUrl).subscribe({
        next,
        error,
      });

      rejectAccessToken(
        httpTesting.expectOne(protectedUrl)
      );

      completeRefresh();

      rejectAccessToken(
        httpTesting.expectOne(protectedUrl)
      );

      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 401,
        })
      );

      expectUnavailable();

      httpTesting.expectNone(`${authUrl}/refresh`);
      httpTesting.expectNone(protectedUrl);
    });

    it('propagates unrelated errors from the retried request', () => {
      completeLogin();

      const error = vi.fn();

      http.get(protectedUrl).subscribe({ error });

      rejectAccessToken(
        httpTesting.expectOne(protectedUrl)
      );

      completeRefresh();

      httpTesting.expectOne(protectedUrl).flush(
        {},
        {
          status: 500,
          statusText: 'Internal Server Error',
        }
      );

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 500,
        })
      );

      expect(authService.isAuthenticated()).toBe(true);

      httpTesting.expectNone(`${authUrl}/refresh`);
    });
  });

  describe('non-retryable failures', () => {
    it.each([
      { status: 401, code: 'MISSING_ACCESS_TOKEN' },
      { status: 401, code: 'INVALID_CREDENTIALS' },
      { status: 401, code: 'UNKNOWN_ERROR' },
      { status: 403, code: 'INVALID_ACCESS_TOKEN' },
      { status: 403, code: 'ACCOUNT_BANNED' },
      { status: 403, code: 'ACCOUNT_SUSPENDED' },
      { status: 404, code: 'UNKNOWN_ERROR' },
      { status: 422, code: 'UNKNOWN_ERROR' },
      { status: 429, code: 'AUTH_RATE_LIMITED' },
      { status: 500, code: 'DATABASE_ERROR' },
      { status: 503, code: 'AUTH_SERVICE_UNAVAILABLE' },
    ])(
      'does not retry HTTP $status with $code',
      ({ status, code }) => {
        completeLogin();

        const error = vi.fn();

        http.get(protectedUrl).subscribe({ error });

        httpTesting.expectOne(protectedUrl).flush(
          {
            code,
            detail: 'Request failed',
          },
          {
            status,
            statusText: 'Error',
          }
        );

        expect(error).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            status,
            error: expect.objectContaining({ code }),
          })
        );

        httpTesting.expectNone(`${authUrl}/refresh`);
        httpTesting.expectNone(protectedUrl);
      }
    );

    it('does not retry an unstructured 401 response', () => {
      completeLogin();

      const error = vi.fn();

      http.get(protectedUrl).subscribe({ error });

      httpTesting.expectOne(protectedUrl).flush(
        'Unauthorized',
        {
          status: 401,
          statusText: 'Unauthorized',
        }
      );

      expect(error).toHaveBeenCalledTimes(1);

      httpTesting.expectNone(`${authUrl}/refresh`);
      httpTesting.expectNone(protectedUrl);
    });

    it('does not retry network failures', () => {
      completeLogin();

      const error = vi.fn();

      http.get(protectedUrl).subscribe({ error });

      httpTesting.expectOne(protectedUrl).error(
        new ProgressEvent('error')
      );

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 0,
        })
      );

      httpTesting.expectNone(`${authUrl}/refresh`);
      httpTesting.expectNone(protectedUrl);
    });
  });

  // Control rejection order with separately held HTTP requests. Multiple callers can share active
  // recovery or reuse an already installed replacement token.
  describe('concurrent token rejections', () => {
    it('shares one recovery between concurrent rejected requests', () => {
      completeLogin();

      const firstNext = vi.fn();
      const secondNext = vi.fn();

      http.get(protectedUrl).subscribe({
        next: firstNext,
      });

      http.get(protectedUrl).subscribe({
        next: secondNext,
      });

      const originalRequests = httpTesting.match(
        protectedUrl
      );

      expect(originalRequests).toHaveLength(2);

      for (const request of originalRequests) {
        expectBearer(request, authResponse.access_token);
        rejectAccessToken(request);
      }

      completeRefresh();

      const retryRequests = httpTesting.match(
        protectedUrl
      );

      expect(retryRequests).toHaveLength(2);

      for (const request of retryRequests) {
        expectBearer(
          request,
          refreshedResponse.access_token
        );

        request.flush(protectedResponse);
      }

      expect(firstNext).toHaveBeenCalledExactlyOnceWith(
        protectedResponse
      );

      expect(secondNext).toHaveBeenCalledExactlyOnceWith(
        protectedResponse
      );
    });

    it('reuses a replacement token after a delayed rejection', () => {
      completeLogin();

      const firstNext = vi.fn();
      const secondNext = vi.fn();

      http.get(protectedUrl).subscribe({
        next: firstNext,
      });

      http.get(protectedUrl).subscribe({
        next: secondNext,
      });

      const originalRequests = httpTesting.match(
        protectedUrl
      );

      expect(originalRequests).toHaveLength(2);

      rejectAccessToken(originalRequests[0]);

      completeRefresh();

      const firstRetry = httpTesting.expectOne(
        protectedUrl
      );

      expectBearer(
        firstRetry,
        refreshedResponse.access_token
      );

      firstRetry.flush(protectedResponse);

      rejectAccessToken(originalRequests[1]);

      httpTesting.expectNone(`${authUrl}/refresh`);

      const secondRetry = httpTesting.expectOne(
        protectedUrl
      );

      expectBearer(
        secondRetry,
        refreshedResponse.access_token
      );

      secondRetry.flush(protectedResponse);

      expect(firstNext).toHaveBeenCalledTimes(1);
      expect(secondNext).toHaveBeenCalledTimes(1);
    });

    it('joins an ongoing proactive refresh after token rejection', () => {
      completeLogin();

      const next = vi.fn();

      http.get(protectedUrl).subscribe({ next });

      const originalRequest = httpTesting.expectOne(
        protectedUrl
      );

      authService.refreshAccessToken().subscribe();

      rejectAccessToken(originalRequest);

      completeRefresh();

      const retryRequest = httpTesting.expectOne(
        protectedUrl
      );

      expectBearer(
        retryRequest,
        refreshedResponse.access_token
      );

      retryRequest.flush(protectedResponse);

      expect(next).toHaveBeenCalledExactlyOnceWith(
        protectedResponse
      );
    });
  });

  describe('failed reactive recovery', () => {
    it('does not fall back to a rejected token after temporary failure', () => {
      completeLogin();

      const next = vi.fn();
      const error = vi.fn();

      http.get(protectedUrl).subscribe({
        next,
        error,
      });

      rejectAccessToken(
        httpTesting.expectOne(protectedUrl)
      );

      failRefreshTemporarily();

      expect(next).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(1);

      expectUnavailable();

      httpTesting.expectNone(protectedUrl);
    });

    it('clears the session after definitive recovery failure', () => {
      completeLogin();

      const error = vi.fn();

      http.get(protectedUrl).subscribe({ error });

      rejectAccessToken(
        httpTesting.expectOne(protectedUrl)
      );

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

      expect(error).toHaveBeenCalledTimes(1);

      expect(authService.state()).toEqual({
        status: 'unauthenticated',
      });

      httpTesting.expectNone(protectedUrl);
    });

    it('respects an existing cooldown after token rejection', () => {
      completeLogin();

      authService.refreshAccessToken().subscribe({
        error: vi.fn(),
      });

      failRefreshTemporarily();

      const error = vi.fn();

      http.get(protectedUrl).subscribe({ error });

      rejectAccessToken(
        httpTesting.expectOne(protectedUrl)
      );

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'REFRESH_COOLDOWN_ACTIVE',
        })
      );

      expectUnavailable();

      httpTesting.expectNone(`${authUrl}/refresh`);
      httpTesting.expectNone(protectedUrl);
    });

    it('does not accept the same rejected token from recovery', () => {
      completeLogin();

      const next = vi.fn();
      const error = vi.fn();

      http.get(protectedUrl).subscribe({
        next,
        error,
      });

      rejectAccessToken(
        httpTesting.expectOne(protectedUrl)
      );

      httpTesting.expectOne(`${authUrl}/refresh`).flush(
        authResponse
      );

      expect(next).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(1);

      expectUnavailable();

      httpTesting.expectNone(`${authUrl}/me`);
      httpTesting.expectNone(protectedUrl);
    });

    it('permits recovery after the cooldown expires', () => {
      completeLogin();

      http.get(protectedUrl).subscribe({
        error: vi.fn(),
      });

      rejectAccessToken(
        httpTesting.expectOne(protectedUrl)
      );

      failRefreshTemporarily();

      vi.mocked(Date.now).mockReturnValue(
        initialTime + 30_000
      );

      const next = vi.fn();

      http.get(protectedUrl).subscribe({ next });

      completeRefresh();

      const request = httpTesting.expectOne(protectedUrl);

      expectBearer(
        request,
        refreshedResponse.access_token
      );

      request.flush(protectedResponse);

      expect(next).toHaveBeenCalledExactlyOnceWith(
        protectedResponse
      );
    });
  });

  describe('explicit rejected-token invalidation', () => {
    it('invalidates the current token without starting recovery', () => {
      completeLogin();

      authService.invalidateRejectedAccessToken(
        authResponse.access_token
      );

      expectUnavailable();

      httpTesting.expectNone(`${authUrl}/refresh`);
    });

    it('does not invalidate a newer token when an older token is rejected', () => {
      completeLogin();

      authService.refreshAccessToken().subscribe();

      completeRefresh();

      authService.invalidateRejectedAccessToken(
        authResponse.access_token
      );

      expect(authService.isAuthenticated()).toBe(true);

      const next = vi.fn();

      authService.getAccessToken().subscribe({ next });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        refreshedResponse.access_token
      );

      httpTesting.expectNone(() => true);
    });
  });

  describe('account restrictions', () => {
    it.each([
      'ACCOUNT_BANNED',
      'ACCOUNT_SUSPENDED',
      'ACCOUNT_VERIFICATION_REQUIRED',
    ])('invalidates the session for %s', (code) => {
      completeLogin();
      const generation = authService.sessionGeneration;
      const error = vi.fn();
      http.get(protectedUrl).subscribe({ error });
      const body = { code, detail: 'Account restricted' };
      httpTesting.expectOne(protectedUrl).flush(body, {
        status: 403,
        statusText: 'Forbidden',
      });
      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ status: 403, error: body })
      );
      expect(authService.state()).toEqual({ status: 'unauthenticated' });
      expect(authService.currentUser()).toBeNull();
      expect(authService.sessionGeneration).toBe(generation + 1);
      httpTesting.expectNone(`${authUrl}/refresh`);
      httpTesting.expectNone(protectedUrl);
    });

    it('invalidates the session after a restriction on retry', () => {
      completeLogin();
      const error = vi.fn();
      http.get(protectedUrl).subscribe({ error });
      rejectAccessToken(httpTesting.expectOne(protectedUrl));
      completeRefresh();
      const body = { code: 'ACCOUNT_SUSPENDED', detail: 'Suspended' };
      httpTesting.expectOne(protectedUrl).flush(body, {
        status: 403,
        statusText: 'Forbidden',
      });
      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ status: 403, error: body })
      );
      expect(authService.state()).toEqual({ status: 'unauthenticated' });
      httpTesting.expectNone(`${authUrl}/refresh`);
      httpTesting.expectNone(protectedUrl);
    });

    it.each(['UNTRUSTED_ORIGIN', 'UNKNOWN_ERROR'])(
      'preserves the session for %s', (code) => {
        completeLogin();
        const error = vi.fn();
        http.get(protectedUrl).subscribe({ error });
        httpTesting.expectOne(protectedUrl).flush({ code, detail: 'Forbidden' }, {
          status: 403,
          statusText: 'Forbidden',
        });
        expect(error).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ status: 403 })
        );
        expect(authService.isAuthenticated()).toBe(true);
        httpTesting.expectNone(`${authUrl}/refresh`);
      }
    );
  });
});
