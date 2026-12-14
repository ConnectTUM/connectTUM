/**
 * Exercises profile ownership, shared reads, serialized writes and recovery
 * with controlled auth and network signals and a ProfileApiService double.
 * Failure cases distinguish rejected writes from outcomes that require another
 * read.
 */
import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { Subject } from 'rxjs';
import { ProfileApiService } from './profile-api.service';
import { ProfileResponse } from './profile.models';
import { describe, expect, it, vi } from 'vitest';

import { NetworkService } from '../../../core/network/network.service';
import { AuthService } from '../../../core/auth/auth.service';
import { AuthState } from '../../../core/auth/auth-state';
import { CurrentUserResponse } from '../../../core/auth/auth.models';
import { ProfileError } from './profile-error';
import { isSameProfileOwner } from './profile-state';
import { ProfileService } from './profile.service';

const student: CurrentUserResponse = {
  id: 'student-id',
  email: 'student@tum.de',
  role: 'student',
  status: 'active',
  suspended_until: null,
};

describe('Profile ownership', () => {
  const owner = { userId: student.id, generation: 1 };

  it('matches the same identity and generation', () => {
    expect(isSameProfileOwner(owner, { ...owner })).toBe(true);
  });

  it('rejects a different identity', () => {
    expect(isSameProfileOwner(owner, { ...owner, userId: 'other' })).toBe(false);
  });

  it('rejects a different generation for the same identity', () => {
    expect(isSameProfileOwner(owner, { ...owner, generation: 2 })).toBe(false);
  });

  it('does not treat absent owners as matching', () => {
    expect(isSameProfileOwner(null, null)).toBe(false);
    expect(isSameProfileOwner(owner, null)).toBe(false);
    expect(isSameProfileOwner(null, owner)).toBe(false);
  });
});

describe('ProfileError', () => {
  it('preserves its typed error code', () => {
    const error = new ProfileError('PROFILE_NOT_READY');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ProfileError');
    expect(error.code).toBe('PROFILE_NOT_READY');
  });
});

describe('ProfileService foundation', () => {
  const states: AuthState[] = [
    { status: 'initializing' },
    { status: 'unauthenticated' },
    { status: 'unavailable' },
    { status: 'authenticated', user: student },
    { status: 'authenticated', user: { ...student, role: 'admin' } },
  ];

  it.each(states)('starts idle for $status', (initial) => {
    const state = signal<AuthState>(initial);
    TestBed.configureTestingModule({
      providers: [{ provide: ProfileApiService, useValue: {} }, {
        provide: AuthService,
        useValue: {
          state: state.asReadonly(),
          currentUser: computed(() => {
            const current = state();
            return current.status === 'authenticated' ? current.user : null;
          }),
          sessionGeneration: 1,
        },
      }],
    });
    const service = TestBed.inject(ProfileService);
    expect(service.state()).toEqual({ status: 'idle' });
    expect(service.profile()).toBeNull();
    expect(service.isLoading()).toBe(false);
    expect(service.isUpdating()).toBe(false);
    expect(service.isComplete()).toBe(false);
    expect(service.requiresOnboarding()).toBe(false);
  });
});

describe('ProfileService loading', () => {
  const profile: ProfileResponse = {
    id: student.id, first_name: 'Test', last_name: 'Student',
    degree_program: null, degree_level: null, semester: null,
    native_language: null, bio: null, academic_goals: null,
    learning_languages: null, is_complete: false,
    created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z',
  };

  // Give reads and writes independent subjects so one operation can remain pending while
  // another starts or the session changes.
  function setup() {
    const state = signal<AuthState>({ status: 'authenticated', user: student });
    let generation = 1;
    const online = signal(true);
    const response = new Subject<ProfileResponse>();
    const getMyProfile = vi.fn(() => response.asObservable());
    const updateResponse = new Subject<ProfileResponse>();
    const updateMyProfile = vi.fn(() => updateResponse.asObservable());
    TestBed.configureTestingModule({ providers: [
      { provide: NetworkService, useValue: { isOnline: online.asReadonly() } },
      { provide: ProfileApiService, useValue: { getMyProfile, updateMyProfile } },
      { provide: AuthService, useValue: {
        state: state.asReadonly(),
        currentUser: computed(() => {
          const current = state();
          return current.status === 'authenticated' ? current.user : null;
        }),
        get sessionGeneration() { return generation; },
        assertProtectedSession: vi.fn(),
      } },
    ] });
    return { service: TestBed.inject(ProfileService), state, response, getMyProfile, updateResponse, updateMyProfile, online,
      advanceGeneration: () => { generation++; } };
  }

  it('loads lazily, shares requests and caches the result', () => {
    const { service, response, getMyProfile } = setup();
    const first = vi.fn();
    const second = vi.fn();
    const request = service.loadProfile();
    expect(getMyProfile).not.toHaveBeenCalled();
    request.subscribe(first);
    service.loadProfile().subscribe(second);
    expect(service.isLoading()).toBe(true);
    expect(getMyProfile).toHaveBeenCalledTimes(1);
    response.next(profile);
    response.complete();
    expect(first).toHaveBeenCalledExactlyOnceWith(profile);
    expect(second).toHaveBeenCalledExactlyOnceWith(profile);
    expect(service.requiresOnboarding()).toBe(true);
    service.loadProfile().subscribe();
    expect(getMyProfile).toHaveBeenCalledTimes(1);
  });

  it.each([404, 503, 0])('classifies HTTP failure %s', (status) => {
    const { service, response } = setup();
    const error = vi.fn();
    service.loadProfile().subscribe({ error });
    response.error(new HttpErrorResponse({ status }));
    expect(error).toHaveBeenCalledTimes(1);
    expect(service.state().status).toBe(status === 404 ? 'missing' : 'unavailable');
  });

  it.each([
    { value: { ...profile, id: 'other' }, code: 'PROFILE_OWNER_MISMATCH' },
    { value: { ...profile, is_complete: undefined }, code: 'INVALID_PROFILE_RESPONSE' },
  ])('rejects $code', ({ value, code }) => {
    const { service, response } = setup();
    const error = vi.fn();
    service.loadProfile().subscribe({ error });
    response.next(value as ProfileResponse);
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ code }));
    expect(service.state().status).toBe('unavailable');
  });

  it('rejects unauthenticated loading without HTTP', () => {
    const { service, state, getMyProfile } = setup();
    state.set({ status: 'unauthenticated' });
    const error = vi.fn();
    service.loadProfile().subscribe({ error });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ code: 'PROFILE_NOT_READY' }));
    expect(getMyProfile).not.toHaveBeenCalled();
  });

  // Change the generation while retaining the account ID so an identity-only implementation would
  // accept the held response.
  it('rejects a response from an earlier session of the same user', () => {
    const { service, state, response, advanceGeneration } = setup();
    const error = vi.fn();
    service.loadProfile().subscribe({ error });
    advanceGeneration();
    state.set({ status: 'authenticated', user: { ...student } });
    response.next(profile);
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ code: 'PROFILE_SESSION_SUPERSEDED' }));
    expect(service.profile()).toBeNull();
  });

  it('rejects updates before loading a profile', () => {
    const { service, updateMyProfile } = setup();
    const error = vi.fn();
    service.updateProfile({ semester: 5 }).subscribe({ error });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ code: 'PROFILE_NOT_READY' }));
    expect(updateMyProfile).not.toHaveBeenCalled();
  });

  // Keep the first PATCH outstanding to test the write slot and the visibility of the last
  // confirmed snapshot at the same time.
  it('updates lazily, rejects concurrent writes and preserves cached reads', () => {
    const { service, response, updateResponse, updateMyProfile, getMyProfile } = setup();
    service.loadProfile().subscribe();
    response.next(profile);
    response.complete();
    const payload = { semester: 5 };
    const request = service.updateProfile(payload);
    expect(updateMyProfile).not.toHaveBeenCalled();
    const next = vi.fn();
    request.subscribe(next);
    expect(service.isUpdating()).toBe(true);
    expect(service.profile()).toEqual(profile);
    const error = vi.fn();
    service.updateProfile({ semester: 6 }).subscribe({ error });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ code: 'PROFILE_UPDATE_IN_PROGRESS' }));
    service.loadProfile().subscribe();
    expect(getMyProfile).toHaveBeenCalledTimes(1);
    expect(updateMyProfile).toHaveBeenCalledExactlyOnceWith(payload);
    const updated = { ...profile, semester: 5 };
    updateResponse.next(updated);
    updateResponse.complete();
    expect(next).toHaveBeenCalledExactlyOnceWith(updated);
    expect(service.profile()).toEqual(updated);
    expect(service.isUpdating()).toBe(false);
  });

  it.each([400, 409, 422, 429, 404, 0, 503])('handles update failure %s', (status) => {
    const { service, response, updateResponse, updateMyProfile } = setup();
    service.loadProfile().subscribe();
    response.next(profile);
    response.complete();
    const error = vi.fn();
    service.updateProfile({ semester: 5 }).subscribe({ error });
    updateResponse.error(new HttpErrorResponse({ status }));
    expect(error).toHaveBeenCalledTimes(1);
    expect(service.isUpdating()).toBe(false);
    expect(service.state().status).toBe(
      status === 404 ? 'missing' : [400, 409, 422, 429].includes(status) ? 'ready' : 'unavailable'
    );
    expect(updateMyProfile).toHaveBeenCalledTimes(1);
  });

  it.each([
    { value: { ...profile, id: 'other' }, code: 'PROFILE_OWNER_MISMATCH' },
    { value: { ...profile, is_complete: undefined }, code: 'INVALID_PROFILE_RESPONSE' },
  ])('rejects update response $code', ({ value, code }) => {
    const { service, response, updateResponse } = setup();
    service.loadProfile().subscribe();
    response.next(profile);
    response.complete();
    const error = vi.fn();
    service.updateProfile({ semester: 5 }).subscribe({ error });
    updateResponse.next(value as ProfileResponse);
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ code }));
    expect(service.state().status).toBe('unavailable');
    expect(service.isUpdating()).toBe(false);
  });

  it('rejects an update response from an earlier session', () => {
    const { service, state, response, updateResponse, advanceGeneration } = setup();
    service.loadProfile().subscribe();
    response.next(profile);
    response.complete();
    const error = vi.fn();
    service.updateProfile({ semester: 5 }).subscribe({ error });
    advanceGeneration();
    state.set({ status: 'authenticated', user: { ...student } });
    updateResponse.next({ ...profile, semester: 5 });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ code: 'PROFILE_SESSION_SUPERSEDED' }));
    expect(service.profile()).toBeNull();
    expect(service.isUpdating()).toBe(false);
  });

  it('automatically loads after start and authentication', () => {
    const { service, state, response, getMyProfile } = setup();
    state.set({ status: 'initializing' });
    service.start();
    TestBed.tick();
    expect(getMyProfile).not.toHaveBeenCalled();
    state.set({ status: 'authenticated', user: student });
    TestBed.tick();
    expect(getMyProfile).toHaveBeenCalledTimes(1);
    response.next(profile);
    response.complete();
    state.set({ status: 'authenticated', user: { ...student } });
    TestBed.tick();
    expect(getMyProfile).toHaveBeenCalledTimes(1);
    expect(service.profile()).toEqual(profile);
  });

  it('hides cached data during temporary unavailability and restores it', () => {
    const { service, state, response, getMyProfile } = setup();
    service.start();
    TestBed.tick();
    response.next(profile);
    response.complete();
    state.set({ status: 'unavailable' });
    expect(service.profile()).toBeNull();
    TestBed.tick();
    state.set({ status: 'authenticated', user: student });
    TestBed.tick();
    expect(service.profile()).toEqual(profile);
    expect(getMyProfile).toHaveBeenCalledTimes(1);
  });

  it('clears cached data on logout and reloads for a new session', () => {
    const { service, state, response, getMyProfile, advanceGeneration } = setup();
    service.start();
    TestBed.tick();
    response.next(profile);
    response.complete();
    advanceGeneration();
    state.set({ status: 'unauthenticated' });
    expect(service.profile()).toBeNull();
    TestBed.tick();
    const replacement = new Subject<ProfileResponse>();
    getMyProfile.mockReturnValueOnce(replacement.asObservable());
    advanceGeneration();
    state.set({ status: 'authenticated', user: student });
    TestBed.tick();
    expect(getMyProfile).toHaveBeenCalledTimes(2);
    expect(service.isLoading()).toBe(true);
    replacement.next(profile);
    replacement.complete();
    expect(service.profile()).toEqual(profile);
  });

  it('does not automatically loop after a failed load', () => {
    const { service, response, getMyProfile } = setup();
    service.start();
    TestBed.tick();
    response.error(new HttpErrorResponse({ status: 503 }));
    TestBed.tick();
    expect(service.state().status).toBe('unavailable');
    expect(getMyProfile).toHaveBeenCalledTimes(1);
  });

  it('recovers an unavailable profile on reconnection', () => {
    const { service, online, response, getMyProfile } = setup();
    service.start();
    TestBed.tick();
    response.error(new HttpErrorResponse({ status: 0 }));
    online.set(false);
    TestBed.tick();
    const replacement = new Subject<ProfileResponse>();
    getMyProfile.mockReturnValueOnce(replacement.asObservable());
    online.set(true);
    TestBed.tick();
    expect(getMyProfile).toHaveBeenCalledTimes(2);
    replacement.next(profile);
    replacement.complete();
    expect(service.profile()).toEqual(profile);
  });

  it('blocks both load and retry during a rate-limit cooldown', () => {
    const { service, response, getMyProfile } = setup();
    const error = vi.fn();
    service.loadProfile().subscribe({ error });
    response.error(new HttpErrorResponse({ status: 429 }));
    service.loadProfile().subscribe({ error });
    service.retryProfile().subscribe({ error });
    expect(error).toHaveBeenCalledTimes(3);
    expect(error).toHaveBeenLastCalledWith(expect.objectContaining({ code: 'PROFILE_RETRY_COOLDOWN_ACTIVE' }));
    expect(getMyProfile).toHaveBeenCalledTimes(1);
  });

  it('does not send requests while offline', () => {
    const { service, online, getMyProfile } = setup();
    online.set(false);
    const error = vi.fn();
    service.loadProfile().subscribe({ error });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ code: 'PROFILE_OFFLINE' }));
    expect(service.state().status).toBe('unavailable');
    expect(getMyProfile).not.toHaveBeenCalled();
  });

  it('defers reconnection recovery until authentication returns', () => {
    const { service, state, online, response, getMyProfile } = setup();
    service.start();
    TestBed.tick();
    response.error(new HttpErrorResponse({ status: 0 }));
    online.set(false);
    state.set({ status: 'unavailable' });
    TestBed.tick();
    online.set(true);
    TestBed.tick();
    expect(getMyProfile).toHaveBeenCalledTimes(1);

    const replacement = new Subject<ProfileResponse>();
    getMyProfile.mockReturnValueOnce(replacement.asObservable());
    state.set({ status: 'authenticated', user: student });
    TestBed.tick();
    expect(getMyProfile).toHaveBeenCalledTimes(2);
    replacement.error(new HttpErrorResponse({ status: 503 }));
    TestBed.tick();
    expect(getMyProfile).toHaveBeenCalledTimes(2);
    expect(service.state().status).toBe('unavailable');
  });

  it('preserves a missing profile during an offline retry', () => {
    const { service, online, response, getMyProfile } = setup();
    service.start();
    TestBed.tick();
    response.error(new HttpErrorResponse({ status: 404 }));
    online.set(false);
    TestBed.tick();
    const error = vi.fn();
    service.retryProfile().subscribe({ error });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ code: 'PROFILE_OFFLINE' }));
    expect(service.state().status).toBe('missing');
    online.set(true);
    TestBed.tick();
    expect(getMyProfile).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending GET when destroyed', () => {
    const { service, response } = setup();
    const complete = vi.fn();
    service.loadProfile().subscribe({ complete });
    expect(response.observed).toBe(true);
    TestBed.resetTestingModule();
    expect(response.observed).toBe(false);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending PATCH when destroyed', () => {
    const { service, response, updateResponse } = setup();
    service.loadProfile().subscribe();
    response.next(profile);
    response.complete();
    const complete = vi.fn();
    service.updateProfile({ semester: 5 }).subscribe({ complete });
    expect(updateResponse.observed).toBe(true);
    TestBed.resetTestingModule();
    expect(updateResponse.observed).toBe(false);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it.each([
    { header: '60', seconds: 60 },
    { header: 'invalid', seconds: 30 },
  ])('enforces cooldown for Retry-After $header until its deadline', ({ header, seconds }) => {
    const { service, response, getMyProfile } = setup();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    try {
      const error = vi.fn();
      service.loadProfile().subscribe({ error });
      response.error(new HttpErrorResponse({
        status: 429,
        headers: new HttpHeaders({ 'Retry-After': header }),
      }));
      clock.mockReturnValue(100_000 + seconds * 1000 - 1);
      service.retryProfile().subscribe({ error });
      expect(error).toHaveBeenLastCalledWith(
        expect.objectContaining({ code: 'PROFILE_RETRY_COOLDOWN_ACTIVE' })
      );
      expect(getMyProfile).toHaveBeenCalledTimes(1);

      const replacement = new Subject<ProfileResponse>();
      getMyProfile.mockReturnValueOnce(replacement.asObservable());
      clock.mockReturnValue(100_000 + seconds * 1000);
      service.retryProfile().subscribe();
      expect(getMyProfile).toHaveBeenCalledTimes(2);
      replacement.next(profile);
      replacement.complete();
      expect(service.profile()).toEqual(profile);
    } finally {
      clock.mockRestore();
    }
  });

  // The current owner changes during a simulated cooldown so its deadline can be checked
  // independently of elapsed time.
  it('does not carry a cooldown into a new session', () => {
    const { service, state, response, getMyProfile, advanceGeneration } = setup();
    service.start();
    TestBed.tick();
    response.error(new HttpErrorResponse({ status: 429 }));
    advanceGeneration();
    state.set({ status: 'unauthenticated' });
    TestBed.tick();
    const replacement = new Subject<ProfileResponse>();
    getMyProfile.mockReturnValueOnce(replacement.asObservable());
    advanceGeneration();
    state.set({ status: 'authenticated', user: student });
    TestBed.tick();
    expect(getMyProfile).toHaveBeenCalledTimes(2);
    replacement.next(profile);
    replacement.complete();
    expect(service.profile()).toEqual(profile);
  });

  it('blocks new PATCH requests during cooldown but permits cached reads', () => {
    const { service, response, updateResponse, updateMyProfile, getMyProfile } = setup();
    service.loadProfile().subscribe();
    response.next(profile);
    response.complete();
    const error = vi.fn();
    service.updateProfile({ semester: 5 }).subscribe({ error });
    updateResponse.error(new HttpErrorResponse({ status: 429 }));
    service.updateProfile({ semester: 6 }).subscribe({ error });
    expect(error).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: 'PROFILE_RETRY_COOLDOWN_ACTIVE' })
    );
    expect(updateMyProfile).toHaveBeenCalledTimes(1);
    const next = vi.fn();
    service.loadProfile().subscribe(next);
    expect(next).toHaveBeenCalledExactlyOnceWith(profile);
    expect(getMyProfile).toHaveBeenCalledTimes(1);
    expect(service.isUpdating()).toBe(false);
  });

  // Treat the failed write response as ambiguous. The subsequent read supplies the confirmed state
  // and the request counts detect any repeated write.
  it('reconciles an uncertain PATCH outcome through GET without resubmitting', () => {
    const { service, response, updateResponse, updateMyProfile, getMyProfile } = setup();
    service.loadProfile().subscribe();
    response.next(profile);
    response.complete();
    service.updateProfile({ semester: 5 }).subscribe({ error: vi.fn() });
    updateResponse.error(new HttpErrorResponse({ status: 0 }));
    expect(service.state().status).toBe('unavailable');
    expect(service.profile()).toBeNull();

    const replacement = new Subject<ProfileResponse>();
    getMyProfile.mockReturnValueOnce(replacement.asObservable());
    service.retryProfile().subscribe();
    const updated = { ...profile, semester: 5 };
    replacement.next(updated);
    replacement.complete();
    expect(service.profile()).toEqual(updated);
    expect(getMyProfile).toHaveBeenCalledTimes(2);
    expect(updateMyProfile).toHaveBeenCalledTimes(1);
  });

});
