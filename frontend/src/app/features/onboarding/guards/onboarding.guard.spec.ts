/**
 * Exercises onboarding entry and profile-required routing with signal-backed
 * authentication and profile state. Guard outputs are evaluated in TestBed’s
 * injection context independently of profile requests.
 */
import { firstValueFrom, isObservable } from 'rxjs';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, convertToParamMap, provideRouter, Router, RouterStateSnapshot } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../core/auth/auth.service';
import { AuthState } from '../../../core/auth/auth-state';
import { ProfileState } from '../../profile/data-access/profile-state';
import { ProfileService } from '../../profile/data-access/profile.service';
import { onboardingGuard, profileRequiredGuard } from './onboarding.guard';

describe('Onboarding routing policy', () => {
  // Vary authentication resolution and profile loading independently to expose both waiting
  // conditions before a redirect or allow decision.
  function setup(role: 'student' | 'admin', complete: boolean, initializing = false, loading = false) {
    const state = signal<AuthState>({ status: 'authenticated', user: {
      id: 'user', email: 'user@tum.de', role, status: 'active', suspended_until: null
    } });
    const authenticated = state();
    const profile = {
      id: 'student', first_name: 'Test', last_name: 'Student',
      degree_program: 'Informatics', degree_level: 'Bachelor', semester: 3,
      native_language: 'German', bio: null, academic_goals: null, learning_languages: null,
      created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
      is_complete: true
    };
    const profileState = signal<ProfileState>(loading ? { status: 'loading' } : { status: 'ready', profile: { ...profile, is_complete: complete } });
    if (initializing) state.set({ status: 'initializing' });
    TestBed.configureTestingModule({ providers: [provideRouter([]),
      { provide: AuthService, useValue: { state } },
      { provide: ProfileService, useValue: { state: profileState, isComplete: () => { const value = profileState(); return value.status === 'ready' && value.profile.is_complete; } } }
    ] });
    const route = { queryParamMap: convertToParamMap({ returnUrl: '/groups' }) } as ActivatedRouteSnapshot;
    const target = { url: '/groups' } as RouterStateSnapshot;
    return { state, authenticated, profileState, profile, required: () => TestBed.runInInjectionContext(() => profileRequiredGuard(route, target)),
      onboarding: () => TestBed.runInInjectionContext(() => onboardingGuard(route, target)),
      router: TestBed.inject(Router) };
  }

  async function result(value: ReturnType<typeof profileRequiredGuard>) {
    return isObservable(value) ? firstValueFrom(value) : await value;
  }

  it('redirects an incomplete student to onboarding', async () => {
    const { required, router } = setup('student', false);
    expect(await result(required())).toEqual(router.createUrlTree(['/onboarding'], { queryParams: { returnUrl: '/groups' } }));
  });

  it('allows an incomplete student to enter onboarding', async () => {
    expect(await result(setup('student', false).onboarding())).toBe(true);
  });

  it('allows a complete student and redirects away from onboarding', async () => {
    const { required, onboarding, router } = setup('student', true);
    expect(await result(required())).toBe(true);
    expect(await result(onboarding())).toEqual(router.parseUrl('/groups'));
  });

  it('exempts administrators from completeness enforcement', async () => {
    const { required, onboarding, router } = setup('admin', false);
    expect(await result(required())).toBe(true);
    expect(await result(onboarding())).toEqual(router.parseUrl('/groups'));
  });
  it.each(['required', 'onboarding'] as const)('waits for restoration in the %s guard', guard => {
    const fixture = setup('student', true, true);
    const pending = fixture[guard]();
    expect(isObservable(pending)).toBe(true);
    const received = vi.fn();
    if (!isObservable(pending)) throw new Error('Expected observable guard');
    const subscription = pending.subscribe(received);
    TestBed.tick();
    expect(received).not.toHaveBeenCalled();
    fixture.state.set(fixture.authenticated);
    TestBed.tick();
    expect(received).toHaveBeenCalledExactlyOnceWith(
      guard === 'required' ? true : fixture.router.parseUrl('/groups')
    );
    subscription.unsubscribe();
  });
  it.each(['required', 'onboarding'] as const)('waits for profile retrieval in the %s guard', guard => {
    const fixture = setup('student', false, false, true);
    const pending = fixture[guard]();
    if (!isObservable(pending)) throw new Error('Expected observable guard');
    const received = vi.fn();
    const subscription = pending.subscribe(received);
    TestBed.tick();
    expect(received).not.toHaveBeenCalled();
    fixture.profileState.set({ status: 'ready', profile: fixture.profile });
    TestBed.tick();
    expect(received).toHaveBeenCalledExactlyOnceWith(
      guard === 'required' ? true : fixture.router.parseUrl('/groups')
    );
    subscription.unsubscribe();
  });

  it('routes a failed profile retrieval to recovery', () => {
    const fixture = setup('student', false, false, true);
    const pending = fixture.required();
    if (!isObservable(pending)) throw new Error('Expected observable guard');
    const received = vi.fn();
    const subscription = pending.subscribe(received);
    TestBed.tick();
    expect(received).not.toHaveBeenCalled();
    fixture.profileState.set({ status: 'unavailable' });
    TestBed.tick();
    expect(received).toHaveBeenCalledExactlyOnceWith(fixture.router.createUrlTree(['/onboarding'], {
      queryParams: { returnUrl: '/groups' }
    }));
    subscription.unsubscribe();
  });
});
