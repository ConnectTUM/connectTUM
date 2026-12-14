/**
 * Exercises the administrator guard’s redirect, cancellation and access
 * decisions for resolved auth states. TestBed supplies the guard injection
 * context, a router for URL trees and a writable auth signal.
 */
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, RouterStateSnapshot, Router, UrlTree, provideRouter } from '@angular/router';
import { firstValueFrom, isObservable } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from '../auth.service';
import { AuthState } from '../auth-state';
import { CurrentUserResponse } from '../auth.models';
import { adminGuard } from './admin.guard';

describe('adminGuard', () => {
  const state = signal<AuthState>({ status: 'initializing' });
  const user: CurrentUserResponse = { id: 'user', email: 'student@tum.de', role: 'student', status: 'active', suspended_until: null };
  const cases: [AuthState, boolean | string][] = [
    [{ status: 'unauthenticated' }, "/login?returnUrl=%2Fgroups"],
    [{ status: 'authenticated', user: { ...user, role: 'student' } }, "/discover/study"],
    [{ status: 'authenticated', user: { ...user, role: 'admin' } }, true],
    [{ status: 'unavailable' }, false]
  ];

  beforeEach(() => {
    state.set({ status: 'initializing' });
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthService, useValue: { state: state.asReadonly() } }]
    });
  });

  function evaluate() {
    const result = TestBed.runInInjectionContext(() => adminGuard(
      {} as ActivatedRouteSnapshot,
      { url: '/groups' } as RouterStateSnapshot
    ));
    if (!isObservable(result)) throw new Error('Expected observable guard result');
    return firstValueFrom(result);
  }

  it.each(cases)('handles resolved state %j', async (authState, expected) => {
    state.set(authState);
    const result = await evaluate();
    expect(result instanceof UrlTree ? TestBed.inject(Router).serializeUrl(result) : result).toBe(expected);
  });

  // Subscribe while the signal is initializing and publish a resolved value to exercise the
  // asynchronous guard branch.
  it('waits for initialization to finish', async () => {
    let completed = false;
    const result = evaluate().then(value => { completed = true; return value; });
    TestBed.tick();
    await Promise.resolve();
    expect(completed).toBe(false);
    state.set({ status: 'authenticated', user: { ...user, role: 'admin' } });
    TestBed.tick();
    const value = await result;
    expect(value instanceof UrlTree ? TestBed.inject(Router).serializeUrl(value) : value).toBe(true);
  });
});
