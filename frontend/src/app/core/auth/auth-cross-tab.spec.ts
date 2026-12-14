/**
 * Exercises AuthService’s response to cross-tab session messages with a
 * coordinator double and controlled HTTP. It observes invalidation,
 * reconciliation and publication from one service instance.
 */
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { defer, Observable, Subject, switchMap } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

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

describe('AuthService cross-tab synchronization', () => {
  let service: AuthService;
  let httpTesting: HttpTestingController;
  let events: Subject<AuthSessionEvent>;

  const publish = vi.fn();

  // Supply operations through a coordinator stub. Individual scenarios can defer entry to
  // reproduce a message arriving before a lock callback runs.
  const runExclusive = vi.fn(
    <T>(operation: () => Observable<T>): Observable<T> =>
      defer(operation)
  );

  const baseUrl = '/api/v1/auth';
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

  const otherUser: CurrentUserResponse = {
    ...studentUser,
    id: '550e8400-e29b-41d4-a716-446655440001',
    email: 'other@tum.de',
  };

  function completeLogin(): void {
    service.login(loginPayload).subscribe();

    httpTesting.expectOne(`${baseUrl}/login`).flush(
      authResponse
    );

    httpTesting.expectOne(`${baseUrl}/me`).flush(
      studentUser
    );
  }

  function completeRefresh(
    user: CurrentUserResponse = studentUser
  ): void {
    httpTesting.expectOne(`${baseUrl}/refresh`).flush(
      renewedResponse
    );

    const request = httpTesting.expectOne(`${baseUrl}/me`);

    expect(
      request.request.headers.get('Authorization')
    ).toBe(`Bearer ${renewedResponse.access_token}`);

    request.flush(user);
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

  function expectAuthenticated(
    user: CurrentUserResponse = studentUser
  ): void {
    expect(service.state()).toEqual({
      status: 'authenticated',
      user,
    });

    expect(service.isAuthenticated()).toBe(true);
    expect(service.currentUser()).toEqual(user);
  }

  function expectUnavailable(): void {
    expect(service.state()).toEqual({
      status: 'unavailable',
    });

    expect(service.isAuthenticated()).toBe(false);
    expect(service.currentUser()).toBeNull();
    expect(service.isAdmin()).toBe(false);
  }

  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(initialTime);

    events = new Subject<AuthSessionEvent>();

    publish.mockReset();

    runExclusive.mockReset();
    runExclusive.mockImplementation(
      <T>(operation: () => Observable<T>): Observable<T> =>
        defer(operation)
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
            runExclusive,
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

  describe('outgoing session events', () => {
    it('publishes session establishment only after successful login', () => {
      service.login(loginPayload).subscribe();

      expect(publish).not.toHaveBeenCalled();

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        authResponse
      );

      expect(publish).not.toHaveBeenCalled();

      httpTesting.expectOne(`${baseUrl}/me`).flush(
        studentUser
      );

      expectAuthenticated();

      expect(publish).toHaveBeenCalledExactlyOnceWith(
        'session-established'
      );
    });

    it('publishes session establishment after email verification', () => {
      service.verifyEmail(verificationPayload).subscribe();

      httpTesting.expectOne(`${baseUrl}/verify-email`).flush(
        authResponse
      );

      expect(publish).not.toHaveBeenCalled();

      httpTesting.expectOne(`${baseUrl}/me`).flush(
        studentUser
      );

      expectAuthenticated();

      expect(publish).toHaveBeenCalledExactlyOnceWith(
        'session-established'
      );
    });

    it('does not publish an event after invalid login credentials', () => {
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

      expect(error).toHaveBeenCalledTimes(1);

      expect(service.state()).toEqual({
        status: 'unauthenticated',
      });

      expect(publish).not.toHaveBeenCalled();
    });

    it('does not publish establishment when current-user retrieval fails', () => {
      const error = vi.fn();

      service.login(loginPayload).subscribe({ error });

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        authResponse
      );

      httpTesting.expectOne(`${baseUrl}/me`).flush(
        {},
        {
          status: 503,
          statusText: 'Service Unavailable',
        }
      );

      expect(error).toHaveBeenCalledTimes(1);
      expectUnavailable();
      expect(publish).not.toHaveBeenCalled();
    });

    it('does not publish an event after startup restoration', () => {
      service.restoreSession().subscribe();

      completeRefresh();

      expectAuthenticated();
      expect(publish).not.toHaveBeenCalled();
    });

    it('does not publish an event when startup has no refresh cookie', () => {
      service.restoreSession().subscribe();

      rejectRefresh();

      expect(service.state()).toEqual({
        status: 'unauthenticated',
      });

      expect(publish).not.toHaveBeenCalled();
    });

    it('does not publish an event after ordinary token renewal', () => {
      completeLogin();
      publish.mockClear();

      service.refreshAccessToken().subscribe();

      completeRefresh();

      expectAuthenticated();
      expect(publish).not.toHaveBeenCalled();
    });

    it('publishes session termination after definitive refresh rejection', () => {
      completeLogin();
      publish.mockClear();

      const error = vi.fn();

      service.refreshAccessToken().subscribe({ error });

      rejectRefresh();

      expect(error).toHaveBeenCalledTimes(1);

      expect(service.state()).toEqual({
        status: 'unauthenticated',
      });

      expect(publish).toHaveBeenCalledExactlyOnceWith(
        'session-ended'
      );
    });

    it('does not publish session termination after temporary refresh failure', () => {
      completeLogin();
      publish.mockClear();

      const error = vi.fn();

      service.refreshAccessToken().subscribe({ error });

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

      expect(error).toHaveBeenCalledTimes(1);
      expectAuthenticated();
      expect(publish).not.toHaveBeenCalled();
    });
  });

  // Inject messages directly through the observable. Yielding a microtask allows queued
  // reconciliation to run while the subsequent HTTP outcome stays under test control.
  describe('incoming session events', () => {
    it('restores a session established in another tab', async () => {
      service.restoreSession().subscribe();
      rejectRefresh();

      const generation = service.sessionGeneration;

      events.next('session-established');

      expectUnavailable();

      expect(service.sessionGeneration).toBe(
        generation + 1
      );

      await Promise.resolve();

      completeRefresh();

      expectAuthenticated();
      expect(publish).not.toHaveBeenCalled();
    });

    it('invalidates the previous account before restoring another account', async () => {
      completeLogin();
      publish.mockClear();

      const generation = service.sessionGeneration;

      events.next('session-established');

      expectUnavailable();

      expect(() => {
        service.assertSessionGeneration(generation);
      }).toThrow(
        expect.objectContaining({
          code: 'SESSION_SUPERSEDED',
        })
      );

      await Promise.resolve();

      completeRefresh(otherUser);

      expectAuthenticated(otherUser);
      expect(publish).not.toHaveBeenCalled();
    });

    it('reconciles an ended session with a missing refresh cookie', async () => {
      completeLogin();
      publish.mockClear();

      events.next('session-ended');

      expectUnavailable();

      await Promise.resolve();

      rejectRefresh();

      expect(service.state()).toEqual({
        status: 'unauthenticated',
      });

      expect(publish).not.toHaveBeenCalled();
    });

    it('does not permanently clear a newer session after a delayed termination event', async () => {
      completeLogin();
      publish.mockClear();

      events.next('session-ended');

      expectUnavailable();

      await Promise.resolve();

      completeRefresh(otherUser);

      expectAuthenticated(otherUser);
      expect(publish).not.toHaveBeenCalled();
    });

    it('coalesces multiple incoming events before reconciliation starts', async () => {
      completeLogin();
      publish.mockClear();

      events.next('session-established');
      events.next('session-ended');
      events.next('session-established');

      expectUnavailable();

      httpTesting.expectNone(`${baseUrl}/refresh`);

      await Promise.resolve();

      completeRefresh(otherUser);

      expectAuthenticated(otherUser);

      httpTesting.expectNone(`${baseUrl}/refresh`);

      expect(publish).not.toHaveBeenCalled();
    });

    it('joins reconciliation when an access token is requested', async () => {
      completeLogin();
      publish.mockClear();

      events.next('session-established');

      const next = vi.fn();
      const error = vi.fn();

      service.getAccessToken().subscribe({ next, error });

      await Promise.resolve();

      completeRefresh(otherUser);

      expect(next).toHaveBeenCalledExactlyOnceWith(
        renewedResponse.access_token
      );

      expect(error).not.toHaveBeenCalled();
      expectAuthenticated(otherUser);

      httpTesting.expectNone(`${baseUrl}/refresh`);
      expect(publish).not.toHaveBeenCalled();
    });
  });

  // Hold different phases of authentication open while delivering a message. The stale work and
  // the follow-up restoration can then be checked separately.
  describe('events during authentication operations', () => {
    it('defers reconciliation until an outstanding refresh settles', async () => {
      completeLogin();
      publish.mockClear();

      const next = vi.fn();
      const error = vi.fn();

      service.refreshAccessToken().subscribe({ next, error });

      const request = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      events.next('session-established');

      expectUnavailable();

      await Promise.resolve();

      httpTesting.expectNone(`${baseUrl}/refresh`);

      request.flush(renewedResponse);

      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'SESSION_SUPERSEDED',
        })
      );

      httpTesting.expectNone(`${baseUrl}/me`);

      await Promise.resolve();

      completeRefresh(otherUser);

      expectAuthenticated(otherUser);
      expect(publish).not.toHaveBeenCalled();
    });

    it('prevents an obsolete current-user response from establishing a session', async () => {
      const next = vi.fn();
      const error = vi.fn();

      service.login(loginPayload).subscribe({ next, error });

      httpTesting.expectOne(`${baseUrl}/login`).flush(
        authResponse
      );

      const request = httpTesting.expectOne(
        `${baseUrl}/me`
      );

      events.next('session-established');

      expectUnavailable();

      await Promise.resolve();

      httpTesting.expectNone(`${baseUrl}/refresh`);

      request.flush(studentUser);

      expectUnavailable();
      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'SESSION_SUPERSEDED',
        })
      );

      await Promise.resolve();

      completeRefresh(otherUser);

      expectAuthenticated(otherUser);
      expect(publish).not.toHaveBeenCalled();
    });

    it('reconciles again when a new event supersedes an active restoration', async () => {
      events.next('session-established');

      await Promise.resolve();

      const request = httpTesting.expectOne(
        `${baseUrl}/refresh`
      );

      events.next('session-ended');

      expectUnavailable();

      request.flush(authResponse);

      httpTesting.expectNone(`${baseUrl}/me`);

      await Promise.resolve();

      rejectRefresh();

      expect(service.state()).toEqual({
        status: 'unauthenticated',
      });

      expect(publish).not.toHaveBeenCalled();
    });

    it('does not send an obsolete request after delayed lock acquisition', async () => {
      const lockGranted = new Subject<void>();

      runExclusive.mockImplementationOnce(
        <T>(operation: () => Observable<T>): Observable<T> =>
          lockGranted.pipe(
            switchMap(() => defer(operation))
          )
      );

      const next = vi.fn();
      const error = vi.fn();

      service.login(loginPayload).subscribe({ next, error });

      httpTesting.expectNone(`${baseUrl}/login`);

      events.next('session-established');

      expectUnavailable();

      await Promise.resolve();

      httpTesting.expectNone(`${baseUrl}/refresh`);

      lockGranted.next();
      lockGranted.complete();

      httpTesting.expectNone(`${baseUrl}/login`);

      expect(next).not.toHaveBeenCalled();

      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          code: 'SESSION_SUPERSEDED',
        })
      );

      await Promise.resolve();

      completeRefresh(otherUser);

      expectAuthenticated(otherUser);
      expect(publish).not.toHaveBeenCalled();
    });
  });

  describe('destruction', () => {
    it('unsubscribes from incoming session events', async () => {
      completeLogin();
      publish.mockClear();

      TestBed.resetTestingModule();

      const generation = service.sessionGeneration;

      events.next('session-established');

      await Promise.resolve();

      expect(service.sessionGeneration).toBe(generation);
      expect(publish).not.toHaveBeenCalled();
    });

    it('does not start queued reconciliation after destruction', async () => {
      events.next('session-established');

      expectUnavailable();

      TestBed.resetTestingModule();

      await Promise.resolve();

      httpTesting.expectNone(`${baseUrl}/refresh`);

      expect(runExclusive).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });
  });
});
