/**
 * Verifies authentication endpoint methods, payloads, contexts, credentials and
 * error propagation through Angular’s HTTP testing backend. Session ownership
 * and retry policy belong to AuthService.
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
import { Observable } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { AUTH_MODE } from '../api/api-context';
import { AuthApiService } from './auth-api.service';
import {
  AuthResponse,
  CurrentUserResponse,
  LoginRequest,
  RegisterRequest,
  ResendCodeRequest,
  VerificationCodeResponse,
  VerifyEmailRequest,
} from './auth.models';

describe('AuthApiService', () => {
  let service: AuthApiService;
  let httpTesting: HttpTestingController;

  const baseUrl = '/api/v1/auth';
  const accessToken = 'test-access-token';

  const registerPayload: RegisterRequest = {
    email: 'student@tum.de',
    first_name: 'Test',
    last_name: 'Student',
    password: 'Password123',
  };

  const loginPayload: LoginRequest = {
    email: 'student@tum.de',
    password: 'Password123',
  };

  const verifyEmailPayload: VerifyEmailRequest = {
    email: 'student@tum.de',
    code: '012345',
  };

  const resendCodePayload: ResendCodeRequest = {
    email: 'student@tum.de',
  };

  const verificationCodeResponse: VerificationCodeResponse = {
    detail: 'Verification code sent if the account is available',
    expires_in_seconds: 600,
  };

  const authResponse: AuthResponse = {
    access_token: accessToken,
    expires_in: 3600,
    token_type: 'bearer',
  };

  const currentUserResponse: CurrentUserResponse = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    email: 'student@tum.de',
    role: 'student',
    status: 'active',
    suspended_until: null,
  };

  // Keep the real HttpClient and replace its transport so outgoing request properties can be
  // inspected before synthetic responses are flushed. Verification checks for unexpected
  // outstanding requests.
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });

    service = TestBed.inject(AuthApiService);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpTesting.verify();
  });

  it('creates the service', () => {
    expect(service).toBeTruthy();
  });

  describe('register', () => {
    it('sends a registration request and returns the response', () => {
      const next = vi.fn();

      service.register(registerPayload).subscribe({ next });

      const request = httpTesting.expectOne(`${baseUrl}/register`);

      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual(registerPayload);
      expect(request.request.context.get(AUTH_MODE)).toBe('none');

      request.flush(verificationCodeResponse, {
        status: 202,
        statusText: 'Accepted',
      });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        verificationCodeResponse
      );
    });
  });

  describe('verifyEmail', () => {
    it('sends a verification request and returns authentication data', () => {
      const next = vi.fn();

      service.verifyEmail(verifyEmailPayload).subscribe({ next });

      const request = httpTesting.expectOne(`${baseUrl}/verify-email`);

      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual(verifyEmailPayload);
      expect(request.request.context.get(AUTH_MODE)).toBe('none');

      request.flush(authResponse);

      expect(next).toHaveBeenCalledExactlyOnceWith(authResponse);
    });

    it('preserves leading zeros in the verification code', () => {
      service.verifyEmail(verifyEmailPayload).subscribe();

      const request = httpTesting.expectOne(`${baseUrl}/verify-email`);

      expect(request.request.body.code).toBe('012345');

      request.flush(authResponse);
    });
  });

  describe('resendCode', () => {
    it('sends a resend request and returns the response', () => {
      const next = vi.fn();

      service.resendCode(resendCodePayload).subscribe({ next });

      const request = httpTesting.expectOne(`${baseUrl}/resend-code`);

      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual(resendCodePayload);
      expect(request.request.context.get(AUTH_MODE)).toBe('none');

      request.flush(verificationCodeResponse, {
        status: 202,
        statusText: 'Accepted',
      });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        verificationCodeResponse
      );
    });
  });

  describe('login', () => {
    it('sends a login request and returns authentication data', () => {
      const next = vi.fn();

      service.login(loginPayload).subscribe({ next });

      const request = httpTesting.expectOne(`${baseUrl}/login`);

      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual(loginPayload);
      expect(request.request.context.get(AUTH_MODE)).toBe('none');

      request.flush(authResponse);

      expect(next).toHaveBeenCalledExactlyOnceWith(authResponse);
    });

    it('does not modify the submitted password', () => {
      const payload: LoginRequest = {
        email: 'student@tum.de',
        password: '  Password123  ',
      };

      service.login(payload).subscribe();

      const request = httpTesting.expectOne(`${baseUrl}/login`);

      expect(request.request.body.password).toBe('  Password123  ');

      request.flush(authResponse);
    });
  });

  describe('refresh', () => {
    it('sends a bodyless refresh request and returns authentication data', () => {
      const next = vi.fn();

      service.refresh().subscribe({ next });

      const request = httpTesting.expectOne(`${baseUrl}/refresh`);

      expect(request.request.method).toBe('POST');
      expect(request.request.body).toBeNull();
      expect(request.request.context.get(AUTH_MODE)).toBe('none');

      request.flush(authResponse);

      expect(next).toHaveBeenCalledExactlyOnceWith(authResponse);
    });
  });

  describe('getCurrentUser', () => {
    it('requests the current user using the supplied access token', () => {
      const next = vi.fn();

      service.getCurrentUser(accessToken).subscribe({ next });

      const request = httpTesting.expectOne(`${baseUrl}/me`);

      expect(request.request.method).toBe('GET');
      expect(request.request.body).toBeNull();
      expect(request.request.context.get(AUTH_MODE)).toBe('session');
      expect(request.request.headers.get('Authorization')).toBe(
        `Bearer ${accessToken}`
      );

      request.flush(currentUserResponse);

      expect(next).toHaveBeenCalledExactlyOnceWith(currentUserResponse);
    });

    it('returns an administrator role without modification', () => {
      const next = vi.fn();

      const adminResponse: CurrentUserResponse = {
        ...currentUserResponse,
        role: 'admin',
      };

      service.getCurrentUser(accessToken).subscribe({ next });

      const request = httpTesting.expectOne(`${baseUrl}/me`);

      request.flush(adminResponse);

      expect(next).toHaveBeenCalledExactlyOnceWith(adminResponse);
    });

    it('uses the explicitly supplied token for each request', () => {
      service.getCurrentUser('first-token').subscribe();
      service.getCurrentUser('second-token').subscribe();

      const requests = httpTesting.match(`${baseUrl}/me`);

      expect(requests).toHaveLength(2);
      expect(requests[0].request.headers.get('Authorization')).toBe(
        'Bearer first-token'
      );
      expect(requests[1].request.headers.get('Authorization')).toBe(
        'Bearer second-token'
      );

      for (const request of requests) {
        request.flush(currentUserResponse);
      }
    });
  });

  describe('logout', () => {
    it('sends a bodyless authenticated logout request', () => {
      const complete = vi.fn();
      const error = vi.fn();

      service.logout(accessToken).subscribe({ complete, error });

      const request = httpTesting.expectOne(`${baseUrl}/logout`);

      expect(request.request.method).toBe('POST');
      expect(request.request.body).toBeNull();
      expect(request.request.context.get(AUTH_MODE)).toBe('session');
      expect(request.request.headers.get('Authorization')).toBe(
        `Bearer ${accessToken}`
      );

      request.flush(null, {
        status: 204,
        statusText: 'No Content',
      });

      expect(complete).toHaveBeenCalledTimes(1);
      expect(error).not.toHaveBeenCalled();
    });

    it('supports logout without an access token', () => {
      const complete = vi.fn();
      const error = vi.fn();

      service.logout(null).subscribe({ complete, error });

      const request = httpTesting.expectOne(`${baseUrl}/logout`);

      expect(request.request.method).toBe('POST');
      expect(request.request.body).toBeNull();
      expect(request.request.context.get(AUTH_MODE)).toBe('session');
      expect(request.request.headers.has('Authorization')).toBe(false);

      request.flush(null, {
        status: 204,
        statusText: 'No Content',
      });

      expect(complete).toHaveBeenCalledTimes(1);
      expect(error).not.toHaveBeenCalled();
    });
  });

  describe('shared request configuration', () => {
    interface EndpointTestCase {
      endpoint: string;
      execute: () => Observable<unknown>;
      expectedAuthorization: string | null;
    }

    const endpoints: EndpointTestCase[] = [
      {
        endpoint: 'register',
        execute: () => service.register(registerPayload),
        expectedAuthorization: null,
      },
      {
        endpoint: 'verify-email',
        execute: () => service.verifyEmail(verifyEmailPayload),
        expectedAuthorization: null,
      },
      {
        endpoint: 'resend-code',
        execute: () => service.resendCode(resendCodePayload),
        expectedAuthorization: null,
      },
      {
        endpoint: 'login',
        execute: () => service.login(loginPayload),
        expectedAuthorization: null,
      },
      {
        endpoint: 'refresh',
        execute: () => service.refresh(),
        expectedAuthorization: null,
      },
      {
        endpoint: 'me',
        execute: () => service.getCurrentUser(accessToken),
        expectedAuthorization: `Bearer ${accessToken}`,
      },
      {
        endpoint: 'logout',
        execute: () => service.logout(accessToken),
        expectedAuthorization: `Bearer ${accessToken}`,
      },
    ];

    it.each(endpoints)(
      'configures a 15-second timeout for $endpoint',
      ({ endpoint, execute }) => {
        execute().subscribe();

        const request = httpTesting.expectOne(`${baseUrl}/${endpoint}`);

        expect(request.request.timeout).toBe(15_000);

        request.flush(null);
      }
    );

    it.each(endpoints)(
      'configures the expected authentication headers for $endpoint',
      ({ endpoint, execute, expectedAuthorization }) => {
        execute().subscribe();

        const request = httpTesting.expectOne(`${baseUrl}/${endpoint}`);

        expect(request.request.headers.get('Authorization')).toBe(
          expectedAuthorization
        );
        expect(request.request.headers.has('Cookie')).toBe(false);
        expect(request.request.headers.has('Origin')).toBe(false);

        request.flush(null);
      }
    );

    it.each(endpoints)(
      'does not explicitly enable cross-origin credentials for $endpoint',
      ({ endpoint, execute }) => {
        execute().subscribe();

        const request = httpTesting.expectOne(`${baseUrl}/${endpoint}`);

        expect(request.request.withCredentials).toBe(false);

        request.flush(null);
      }
    );

    it('creates independent HTTP contexts for separate requests', () => {
      service.login(loginPayload).subscribe();
      service.refresh().subscribe();

      const loginRequest = httpTesting.expectOne(`${baseUrl}/login`);
      const refreshRequest = httpTesting.expectOne(`${baseUrl}/refresh`);

      expect(loginRequest.request.context).not.toBe(
        refreshRequest.request.context
      );

      loginRequest.request.context.set(AUTH_MODE, 'required');

      expect(
        refreshRequest.request.context.get(AUTH_MODE)
      ).toBe('none');

      loginRequest.flush(authResponse);
      refreshRequest.flush(authResponse);
    });

    it('does not retain access tokens between requests', () => {
      service.getCurrentUser(accessToken).subscribe();

      const currentUserRequest = httpTesting.expectOne(`${baseUrl}/me`);

      expect(currentUserRequest.request.headers.get('Authorization')).toBe(
        `Bearer ${accessToken}`
      );

      currentUserRequest.flush(currentUserResponse);

      service.refresh().subscribe();

      const refreshRequest = httpTesting.expectOne(`${baseUrl}/refresh`);

      expect(refreshRequest.request.headers.has('Authorization')).toBe(false);

      refreshRequest.flush(authResponse);
    });
  });

  describe('Observable behaviour', () => {
    it('does not send a request before subscription', () => {
      const login$ = service.login(loginPayload);

      httpTesting.expectNone(`${baseUrl}/login`);

      login$.subscribe();

      const request = httpTesting.expectOne(`${baseUrl}/login`);

      request.flush(authResponse);
    });

    it('does not share refresh requests between independent subscriptions', () => {
      const refresh$ = service.refresh();

      refresh$.subscribe();
      refresh$.subscribe();

      const requests = httpTesting.match(`${baseUrl}/refresh`);

      expect(requests).toHaveLength(2);

      for (const request of requests) {
        request.flush(authResponse);
      }
    });
  });

  describe('error propagation', () => {
    it('propagates structured login errors without modification', () => {
      const error = vi.fn();
      const next = vi.fn();

      const errorBody = {
        code: 'INVALID_CREDENTIALS',
        detail: 'Invalid email or password',
      };

      service.login(loginPayload).subscribe({ next, error });

      const request = httpTesting.expectOne(`${baseUrl}/login`);

      request.flush(errorBody, {
        status: 401,
        statusText: 'Unauthorized',
      });

      expect(next).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 401,
          error: errorBody,
        })
      );

      httpTesting.expectNone(`${baseUrl}/login`);
    });

    it('propagates an invalid refresh token error without retrying', () => {
      const error = vi.fn();

      const errorBody = {
        code: 'INVALID_REFRESH_TOKEN',
        detail: 'Invalid or expired refresh token',
      };

      service.refresh().subscribe({ error });

      const request = httpTesting.expectOne(`${baseUrl}/refresh`);

      request.flush(errorBody, {
        status: 401,
        statusText: 'Unauthorized',
      });

      expect(error).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 401,
          error: errorBody,
        })
      );

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('propagates validation errors without modification', () => {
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

      service.register(registerPayload).subscribe({ error });

      const request = httpTesting.expectOne(`${baseUrl}/register`);

      request.flush(errorBody, {
        status: 422,
        statusText: 'Unprocessable Content',
      });

      expect(error).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 422,
          error: errorBody,
        })
      );
    });

    it('preserves rate-limit response headers', () => {
      const error = vi.fn();

      service.resendCode(resendCodePayload).subscribe({ error });

      const request = httpTesting.expectOne(`${baseUrl}/resend-code`);

      request.flush(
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

      expect(error).toHaveBeenCalledTimes(1);

      const response = error.mock.calls[0][0] as HttpErrorResponse;

      expect(response.status).toBe(429);
      expect(response.headers.get('Retry-After')).toBe('60');
    });

    it('propagates network errors without retrying', () => {
      const error = vi.fn();

      service.refresh().subscribe({ error });

      const request = httpTesting.expectOne(`${baseUrl}/refresh`);

      request.error(new ProgressEvent('error'));

      expect(error).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 0,
        })
      );

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('propagates logout failures without retrying', () => {
      const error = vi.fn();
      const complete = vi.fn();

      service.logout(accessToken).subscribe({ error, complete });

      const request = httpTesting.expectOne(`${baseUrl}/logout`);

      request.flush(
        {
          code: 'AUTH_SERVICE_UNAVAILABLE',
          detail: 'Authentication service unavailable',
        },
        {
          status: 503,
          statusText: 'Service Unavailable',
        }
      );

      expect(error).toHaveBeenCalledTimes(1);
      expect(complete).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 503,
        })
      );

      httpTesting.expectNone(`${baseUrl}/logout`);
    });
  });
});
