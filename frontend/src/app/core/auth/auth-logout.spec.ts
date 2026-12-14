/**
 * Exercises local sign-out and pending server cleanup with mocked HTTP, storage
 * and coordinator events. The suite observes ordering and stale-operation
 * protection within the frontend.
 */
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { defer, Observable, Subject } from 'rxjs';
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
  AuthSessionCoordinator,
  AuthSessionEvent,
} from './auth-session-coordinator';
import {
  AuthResponse,
  CurrentUserResponse,
  LoginRequest,
  VerifyEmailRequest,
} from './auth.models';
import { AuthService } from './auth.service';

describe('AuthService logout', () => {
  let service: AuthService;
  let httpTesting: HttpTestingController;
  let events: Subject<AuthSessionEvent>;
  let storage: Map<string, string>;

  const publish = vi.fn();

  const baseUrl = '/api/v1/auth';
  const storageKey = 'connecttum.auth.pendingLogout';
  const initialTime = Date.UTC(2026, 0, 1, 12, 0, 0);

  const loginPayload: LoginRequest = {
    email: 'student@tum.de',
    password: 'Password123',
  };

  const verificationPayload: VerifyEmailRequest = {
    email: 'student@tum.de',
    code: '012345',
  };

  const authResponse: AuthResponse = {
    access_token: 'original-access-token',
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

  function completeLogin(): void {
    service.login(loginPayload).subscribe();

    httpTesting.expectOne(`${baseUrl}/login`).flush(
      authResponse
    );

    httpTesting.expectOne(`${baseUrl}/me`).flush(
      studentUser
    );

    expect(service.isAuthenticated()).toBe(true);
    publish.mockClear();
  }

  function completeLogout(): void {
    httpTesting.expectOne(`${baseUrl}/logout`).flush(
      null,
      {
        status: 204,
        statusText: 'No Content',
      }
    );
  }

  function failLogout(): void {
    httpTesting.expectOne(`${baseUrl}/logout`).flush(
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

  function expectUnauthenticated(): void {
    expect(service.state()).toEqual({
      status: 'unauthenticated',
    });

    expect(service.isAuthenticated()).toBe(false);
    expect(service.isInitializing()).toBe(false);
    expect(service.currentUser()).toBeNull();
    expect(service.isAdmin()).toBe(false);
  }

  function expectPendingLogout(): void {
    expect(service.hasPendingLogout()).toBe(true);
    expect(storage.get(storageKey)).toMatch(/^(true|logout:[0-9a-f]{32})$/);
  }

  function expectNoPendingLogout(): void {
    expect(service.hasPendingLogout()).toBe(false);
    expect(storage.has(storageKey)).toBe(false);
  }

  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(initialTime);

    storage = new Map<string, string>();
    events = new Subject<AuthSessionEvent>();

    publish.mockReset();

    const localStorage = globalThis.document.defaultView!.localStorage;
    const storagePrototype = Object.getPrototypeOf(localStorage) as Storage;

    vi.spyOn(storagePrototype, 'getItem').mockImplementation(
      (key: string) => storage.get(key) ?? null
    );

    vi.spyOn(storagePrototype, 'setItem').mockImplementation(
      (key: string, value: string) => {
        storage.set(key, value);
      }
    );

    vi.spyOn(storagePrototype, 'removeItem').mockImplementation(
      (key: string) => {
        storage.delete(key);
      }
    );

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AuthSessionCoordinator,
          useValue: {
            events$: events.asObservable(),
            publish,
            runExclusive: <T>(
              operation: () => Observable<T>
            ): Observable<T> => defer(operation),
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
      events.complete();
      vi.restoreAllMocks();
    }
  });

  describe('normal logout', () => {
    it('does not start logout before subscription', () => {
      completeLogin();

      service.logout();

      expect(service.isAuthenticated()).toBe(true);
      expectNoPendingLogout();

      httpTesting.expectNone(`${baseUrl}/logout`);
      expect(publish).not.toHaveBeenCalled();
    });

    it('clears the local session before backend logout completes', () => {
      completeLogin();

      const next = vi.fn();
      const complete = vi.fn();

      service.logout().subscribe({ next, complete });

      expectUnauthenticated();
      expectPendingLogout();

      expect(next).not.toHaveBeenCalled();
      expect(complete).not.toHaveBeenCalled();

      completeLogout();

      expectUnauthenticated();
      expectNoPendingLogout();

      expect(next).toHaveBeenCalledExactlyOnceWith(
        undefined
      );

      expect(complete).toHaveBeenCalledTimes(1);
    });

    it('sends the existing access token to the logout endpoint', () => {
      completeLogin();

      service.logout().subscribe();

      const request = httpTesting.expectOne(
        `${baseUrl}/logout`
      );

      expect(request.request.method).toBe('POST');
      expect(request.request.body).toBeNull();

      expect(
        request.request.headers.get('Authorization')
      ).toBe(`Bearer ${authResponse.access_token}`);

      expect(
        request.request.context.get(AUTH_MODE)
      ).toBe('session');

      request.flush(null, {
        status: 204,
        statusText: 'No Content',
      });

      expectNoPendingLogout();
    });

    it('allows logout without an access token', () => {
      service.logout().subscribe();

      const request = httpTesting.expectOne(
        `${baseUrl}/logout`
      );

      expect(
        request.request.headers.has('Authorization')
      ).toBe(false);

      request.flush(null, {
        status: 204,
        statusText: 'No Content',
      });

      expectUnauthenticated();
      expectNoPendingLogout();
    });

    it('persists the marker before broadcasting session termination', () => {
      completeLogin();

      publish.mockImplementation(() => {
        expectPendingLogout();
        expectUnauthenticated();
      });

      service.logout().subscribe();

      expect(publish).toHaveBeenCalledExactlyOnceWith(
        'session-ended'
      );

      completeLogout();
    });

    it('invalidates the previous session generation', () => {
      completeLogin();

      const generation = service.sessionGeneration;

      service.logout().subscribe();

      expect(() => {
        service.assertSessionGeneration(generation);
      }).toThrow(
        expect.objectContaining({
          code: 'SESSION_SUPERSEDED',
        })
      );

      completeLogout();
    });
  });

  describe('logout failures', () => {
    it('retains the marker after backend logout failure', () => {
      completeLogin();

      const error = vi.fn();

      service.logout().subscribe({ error });

      failLogout();

      expectUnauthenticated();
      expectPendingLogout();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 503,
        })
      );

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('retains the marker after a network failure', () => {
      completeLogin();

      const error = vi.fn();

      service.logout().subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/logout`).error(
        new ProgressEvent('error')
      );

      expectUnauthenticated();
      expectPendingLogout();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          status: 0,
        })
      );

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('does not deliver an access token while logout is pending', () => {
      completeLogin();

      service.logout().subscribe();

      const next = vi.fn();
      const error = vi.fn();

      service.getAccessToken().subscribe({ next, error });

      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTHENTICATION_REQUIRED',
        })
      );

      httpTesting.expectNone(`${baseUrl}/refresh`);

      completeLogout();
    });
  });

  // Delay backend acknowledgement to observe shared cleanup, immediate local invalidation and
  // cleanup that survives subscriber departure.
  describe('concurrent logout operations', () => {
    it('shares one backend request between concurrent logout subscribers', () => {
      completeLogin();

      const firstNext = vi.fn();
      const secondNext = vi.fn();

      service.logout().subscribe({ next: firstNext });

      const request = httpTesting.expectOne(
        `${baseUrl}/logout`
      );

      service.logout().subscribe({ next: secondNext });

      httpTesting.expectNone(`${baseUrl}/logout`);

      request.flush(null, {
        status: 204,
        statusText: 'No Content',
      });

      expect(firstNext).toHaveBeenCalledExactlyOnceWith(
        undefined
      );

      expect(secondNext).toHaveBeenCalledExactlyOnceWith(
        undefined
      );

      expect(publish).toHaveBeenCalledExactlyOnceWith(
        'session-ended'
      );

      expectNoPendingLogout();
    });

    it('continues backend cleanup after the consumer unsubscribes', () => {
      completeLogin();

      const next = vi.fn();
      const error = vi.fn();
      const complete = vi.fn();

      const subscription = service.logout().subscribe({
        next,
        error,
        complete,
      });

      const request = httpTesting.expectOne(
        `${baseUrl}/logout`
      );

      subscription.unsubscribe();

      expect(request.cancelled).toBe(false);

      request.flush(null, {
        status: 204,
        statusText: 'No Content',
      });

      expectUnauthenticated();
      expectNoPendingLogout();

      expect(next).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(complete).not.toHaveBeenCalled();
    });

    it('rejects login while logout cleanup is active', () => {
      completeLogin();

      service.logout().subscribe();

      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      expect(error).toHaveBeenCalledTimes(1);

      httpTesting.expectNone(`${baseUrl}/login`);

      completeLogout();
    });
  });

  describe('startup with pending logout', () => {
    it('performs logout instead of restoring the old session', () => {
      storage.set(storageKey, 'true');

      const next = vi.fn();

      service.restoreSession().subscribe({ next });

      expectUnauthenticated();

      httpTesting.expectNone(`${baseUrl}/refresh`);

      completeLogout();

      expectNoPendingLogout();
      expectUnauthenticated();

      expect(next).toHaveBeenCalledExactlyOnceWith(
        undefined
      );
    });

    it('remains unauthenticated when startup cleanup fails', () => {
      storage.set(storageKey, 'true');

      const next = vi.fn();
      const error = vi.fn();

      service.restoreSession().subscribe({ next, error });

      failLogout();

      expectUnauthenticated();
      expectPendingLogout();

      expect(next).toHaveBeenCalledExactlyOnceWith(
        undefined
      );

      expect(error).not.toHaveBeenCalled();

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });

    it('does not restore a session after successful startup cleanup', () => {
      storage.set(storageKey, 'true');

      service.restoreSession().subscribe();

      completeLogout();

      service.restoreSession().subscribe();

      expectUnauthenticated();
      expectNoPendingLogout();

      httpTesting.expectNone(`${baseUrl}/refresh`);
      httpTesting.expectNone(`${baseUrl}/logout`);
    });
  });

  describe('pending logout retry', () => {
    it('does nothing when no logout is pending', () => {
      const next = vi.fn();

      service.retryPendingLogout().subscribe({ next });

      expect(next).toHaveBeenCalledExactlyOnceWith(
        undefined
      );

      httpTesting.expectNone(`${baseUrl}/logout`);
    });

    it('clears the marker after a successful retry', () => {
      completeLogin();

      service.logout().subscribe({
        error: vi.fn(),
      });

      failLogout();

      expectPendingLogout();

      service.retryPendingLogout().subscribe();

      completeLogout();

      expectUnauthenticated();
      expectNoPendingLogout();

      expect(publish).toHaveBeenCalledTimes(1);
    });

    it('retains the marker when retry also fails', () => {
      storage.set(storageKey, 'true');

      const error = vi.fn();

      service.retryPendingLogout().subscribe({ error });

      failLogout();

      expectUnauthenticated();
      expectPendingLogout();
      expect(error).toHaveBeenCalledTimes(1);
    });
  });

  describe('authentication after pending logout', () => {
    it('completes pending cleanup before sending login', () => {
      storage.set(storageKey, 'true');

      service.login(loginPayload).subscribe();

      httpTesting.expectNone(`${baseUrl}/login`);

      completeLogout();

      expectNoPendingLogout();

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(
        studentUser
      );

      expect(service.isAuthenticated()).toBe(true);

      expect(publish).toHaveBeenCalledExactlyOnceWith(
        'session-established'
      );
    });

    it('does not send login when pending cleanup fails', () => {
      storage.set(storageKey, 'true');

      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      failLogout();

      expectPendingLogout();
      expectUnauthenticated();

      expect(error).toHaveBeenCalledTimes(1);

      httpTesting.expectNone(`${baseUrl}/login`);
      httpTesting.expectNone(`${baseUrl}/me`);

      expect(publish).not.toHaveBeenCalled();
    });

    it('completes pending cleanup before email verification', () => {
      storage.set(storageKey, 'true');

      service.verifyEmail(verificationPayload).subscribe();

      httpTesting.expectNone(`${baseUrl}/verify-email`);

      completeLogout();

      httpTesting.expectOne(
        `${baseUrl}/verify-email`
      ).flush(authResponse);

      httpTesting.expectOne(`${baseUrl}/me`).flush(
        studentUser
      );

      expectNoPendingLogout();
      expect(service.isAuthenticated()).toBe(true);
    });
  });

  // Hold renewal or user lookup open when logout starts so the test can check cleanup order and
  // reject stale session publication.
  describe('logout during authentication operations', () => {
    it('waits for an outstanding refresh before backend logout', () => {
      completeLogin();

      const refreshError = vi.fn();

      service.refreshAccessToken().subscribe({
        error: refreshError,
      });

      const refreshRequest = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      service.logout().subscribe();

      expectUnauthenticated();
      expectPendingLogout();

      httpTesting.expectNone(`${baseUrl}/logout`);

      refreshRequest.flush({
        ...authResponse,
        access_token: 'renewed-access-token',
      });

      expect(refreshError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'SESSION_SUPERSEDED',
        })
      );

      httpTesting.expectNone(`${baseUrl}/me`);

      completeLogout();

      expectUnauthenticated();
      expectNoPendingLogout();
    });

    it('prevents an outstanding current-user response from restoring the session', () => {
      const next = vi.fn();
      const error = vi.fn();

      service.login(loginPayload).subscribe({ next, error });

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        authResponse
      );

      const currentUserRequest = httpTesting.expectOne(
        `${baseUrl}/me`
      );

      service.logout().subscribe();

      expectUnauthenticated();
      expectPendingLogout();

      httpTesting.expectNone(`${baseUrl}/logout`);

      currentUserRequest.flush(studentUser);

      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'SESSION_SUPERSEDED',
        })
      );

      completeLogout();

      expectUnauthenticated();
      expectNoPendingLogout();
    });
  });

  describe('cross-tab logout', () => {
    it('invalidates the local session when another tab initiates logout', async () => {
      completeLogin();

      storage.set(storageKey, 'true');

      events.next('session-ended');

      expectUnauthenticated();
      expectPendingLogout();

      await Promise.resolve();

      httpTesting.expectNone(`${baseUrl}/refresh`);
      httpTesting.expectNone(`${baseUrl}/logout`);

      expect(publish).not.toHaveBeenCalled();
    });

    it('does not restore a session from an establishment event while logout is pending', async () => {
      completeLogin();

      storage.set(storageKey, 'true');

      events.next('session-established');

      expectUnauthenticated();
      expectPendingLogout();

      await Promise.resolve();

      httpTesting.expectNone(`${baseUrl}/refresh`);

      expect(publish).not.toHaveBeenCalled();
    });

    it('blocks token delivery when another tab marks logout pending before its event arrives', () => {
      completeLogin();

      storage.set(storageKey, 'true');

      const next = vi.fn();
      const error = vi.fn();

      service.getAccessToken().subscribe({ next, error });

      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'AUTHENTICATION_REQUIRED',
        })
      );

      expectUnauthenticated();
      expectPendingLogout();

      httpTesting.expectNone(`${baseUrl}/refresh`);
    });
  });

  // Change the stored marker while cleanup is in flight to exercise conditional removal after
  // acknowledgement.
  describe('marker consistency during cleanup', () => {
    it('retains a newer marker written during backend logout', () => {
      completeLogin();
      const error = vi.fn();
      service.logout().subscribe({ error });

      const newerMarker = 'logout:0123456789abcdef0123456789abcdef';
      storage.set(storageKey, newerMarker);
      completeLogout();

      expectUnauthenticated();
      expect(storage.get(storageKey)).toBe(newerMarker);
      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ code: 'SESSION_UNAVAILABLE' })
      );

      service.retryPendingLogout().subscribe();
      completeLogout();
      expectNoPendingLogout();
    });

    it('does not send login when persistent marker removal fails', () => {
      storage.set(storageKey, 'true');
      const error = vi.fn();
      const storagePrototype = Object.getPrototypeOf(
        window.localStorage
      ) as Storage;
      vi.mocked(storagePrototype.removeItem).mockImplementationOnce(() => {
        throw new Error('Storage removal failed');
      });

      service.login(loginPayload).subscribe({ error });
      completeLogout();

      expectPendingLogout();
      expect(error).toHaveBeenCalledTimes(1);
      httpTesting.expectNone(`${baseUrl}/login`);
    });
  });

  it('tracks intentional logout immediately and resets intent on login', () => {
    completeLogin();
    expect(service.wasIntentionalLogout).toBe(false);
    service.requestLogout();
    expect(service.wasIntentionalLogout).toBe(true);
    expect(service.isAuthenticated()).toBe(false);
    service.requestLogout();
    completeLogout();
    httpTesting.expectNone(`${baseUrl}/logout`);
    completeLogin();
    expect(service.wasIntentionalLogout).toBe(false);
  });

  it('retains local logout intent when backend cleanup fails', () => {
    completeLogin();
    service.requestLogout();
    failLogout();
    expect(service.wasIntentionalLogout).toBe(true);
    expect(service.state().status).toBe('unauthenticated');
    expect(storage.has(storageKey)).toBe(true);
  });

});
