/**
 * Checks immediate results and the one-result observable used by guards during
 * initialization. TestBed provides a signal whose transition and completion can
 * be observed independently of navigation.
 */
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from '../auth.service';
import { AuthState } from '../auth-state';
import { ResolvedAuthState, resolvedAuthState } from './resolved-auth-state';

describe('resolvedAuthState', () => {
  const state = signal<AuthState>({ status: 'initializing' });
  const authenticated: ResolvedAuthState = {
    status: 'authenticated',
    user: {
      id: 'student', email: 'student@tum.de', role: 'student',
      status: 'active', suspended_until: null,
    },
  };
  const resolvedStates: ResolvedAuthState[] = [
    authenticated, { status: 'unauthenticated' }, { status: 'unavailable' },
  ];

  beforeEach(() => {
    state.set({ status: 'initializing' });
    TestBed.configureTestingModule({
      providers: [{ provide: AuthService, useValue: { state: state.asReadonly() } }],
    });
  });

  it.each(resolvedStates)('returns $status immediately', (resolved) => {
    state.set(resolved);
    const values: ResolvedAuthState[] = [];
    const subscription = TestBed.runInInjectionContext(resolvedAuthState)
      .subscribe(value => values.push(value));
    expect(values).toEqual([resolved]);
    expect(subscription.closed).toBe(true);
  });

  it.each(resolvedStates)('waits for $status and completes', (resolved) => {
    const values: ResolvedAuthState[] = [];
    const subscription = TestBed.runInInjectionContext(resolvedAuthState)
      .subscribe(value => values.push(value));
    TestBed.tick();
    expect(values).toEqual([]);
    state.set(resolved);
    TestBed.tick();
    expect(values).toEqual([resolved]);
    expect(subscription.closed).toBe(true);
  });
});
