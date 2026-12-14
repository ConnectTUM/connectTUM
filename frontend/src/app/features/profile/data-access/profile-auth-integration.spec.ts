/**
 * Integrates real authentication, interceptor and profile services with
 * Angular’s HTTP testing backend and a controlled online signal. The suite
 * checks which session can read, retain or publish a profile.
 */
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authInterceptor } from '../../../core/auth/auth.interceptor';
import { CurrentUserResponse } from '../../../core/auth/auth.models';
import { AuthService } from '../../../core/auth/auth.service';
import { NetworkService } from '../../../core/network/network.service';
import { ProfileResponse } from './profile.models';
import { ProfileService } from './profile.service';

describe('Profile authentication integration', () => {
  const authUrl = '/api/v1/auth';
  const url = '/api/v1/profiles/me';
  const student: CurrentUserResponse = {
    id: '550e8400-e29b-41d4-a716-446655440000', email: 'student@tum.de',
    role: 'student', status: 'active', suspended_until: null,
  };
  const other = { ...student, id: '550e8400-e29b-41d4-a716-446655440001' };
  const profile: ProfileResponse = {
    id: student.id, first_name: 'Test', last_name: 'Student',
    degree_program: null, degree_level: null, semester: null, native_language: null,
    bio: null, academic_goals: null, learning_languages: null, is_complete: false,
    created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z',
  };
  let auth: AuthService;
  let service: ProfileService;
  let http: HttpTestingController;

  // Flush the auth response and identity lookup, then synchronize Angular effects so profile
  // tracking observes the confirmed owner.
  function establish(endpoint: string, user = student, token = 'original-token'): void {
    http.expectOne(`${authUrl}/${endpoint}`).flush({
      access_token: token, expires_in: 3600, token_type: 'bearer',
    });
    http.expectOne(`${authUrl}/me`).flush(user);
    TestBed.tick();
  }

  function login(user = student): void {
    auth.login({ email: user.email, password: 'Password123' }).subscribe();
    establish('login', user);
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(withInterceptors([authInterceptor])),
      provideHttpClientTesting(),
      { provide: NetworkService, useValue: { isOnline: signal(true).asReadonly() } },
    ] });
    auth = TestBed.inject(AuthService);
    service = TestBed.inject(ProfileService);
    http = TestBed.inject(HttpTestingController);
    service.start();
    TestBed.tick();
  });

  afterEach(() => http.verify());

  it('loads the profile after login with the current bearer token', () => {
    login();
    const request = http.expectOne({ method: 'GET', url });
    expect(request.request.headers.get('Authorization')).toBe('Bearer original-token');
    request.flush(profile);
    expect(service.requiresOnboarding()).toBe(true);
  });

  it('loads the profile after restoration', () => {
    auth.restoreSession().subscribe();
    establish('refresh');
    http.expectOne(url).flush(profile);
    expect(service.profile()).toEqual(profile);
  });

  it('preserves the cached profile after ordinary renewal', () => {
    login();
    http.expectOne(url).flush(profile);
    auth.refreshAccessToken().subscribe();
    establish('refresh', student, 'replacement-token');
    http.expectNone(url);
    expect(service.profile()).toEqual(profile);
  });

  it('recovers a rejected token without a competing profile request', () => {
    login();
    http.expectOne(url).flush({ code: 'INVALID_ACCESS_TOKEN', detail: 'Expired' }, {
      status: 401, statusText: 'Unauthorized',
    });
    establish('refresh', student, 'replacement-token');
    const request = http.expectOne(url);
    expect(request.request.headers.get('Authorization')).toBe('Bearer replacement-token');
    request.flush(profile);
    expect(service.profile()).toEqual(profile);
    http.expectNone(url);
  });

  it('hides the profile when an account restriction invalidates authentication', () => {
    login();
    http.expectOne(url).flush(profile);
    service.updateProfile({ semester: 5 }).subscribe({ error: vi.fn() });
    http.expectOne({ method: 'PATCH', url }).flush({ code: 'ACCOUNT_BANNED', detail: 'Banned' }, {
      status: 403, statusText: 'Forbidden',
    });
    expect(auth.isAuthenticated()).toBe(false);
    expect(service.profile()).toBeNull();
    TestBed.tick();
    http.expectNone(url);
  });

  // Keep the old request outstanding during account replacement, then flush it to exercise stale
  // response handling for both reads and writes.
  it.each(['GET', 'PATCH'])('rejects obsolete %s responses after account replacement', (method) => {
    login();
    const error = vi.fn();
    if (method === 'PATCH') {
      http.expectOne(url).flush(profile);
      service.updateProfile({ semester: 5 }).subscribe({ error });
    } else {
      service.loadProfile().subscribe({ error });
    }
    const pending = http.expectOne({ method, url });
    auth.refreshAccessToken().subscribe();
    establish('refresh', other, 'replacement-token');
    const replacement = { ...profile, id: other.id };
    http.expectOne({ method: 'GET', url }).flush(replacement);
    pending.flush(profile);
    expect(error).toHaveBeenCalledTimes(1);
    expect(service.profile()).toEqual(replacement);
    expect(service.isUpdating()).toBe(false);
  });

  it('does not require onboarding for a completed student', () => {
    login();
    http.expectOne(url).flush({ ...profile, degree_program: 'Information Systems',
      degree_level: 'Bachelor', semester: 5, native_language: 'Turkish', is_complete: true });
    expect(service.isComplete()).toBe(true);
    expect(service.requiresOnboarding()).toBe(false);
  });

  it('does not require onboarding for an incomplete administrator', () => {
    login({ ...student, role: 'admin' });
    http.expectOne(url).flush(profile);
    expect(service.isComplete()).toBe(false);
    expect(service.requiresOnboarding()).toBe(false);
  });
});
