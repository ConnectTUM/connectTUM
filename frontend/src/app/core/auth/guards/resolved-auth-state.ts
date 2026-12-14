import { inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { filter, Observable, of, take } from 'rxjs';
import { AuthService } from '../auth.service';
import { AuthState } from '../auth-state';

/** A session state on which a guard can decide, including temporary unavailability. */
export type ResolvedAuthState = Exclude<AuthState, { status: 'initializing' }>;

/**
 * Takes a one-shot auth snapshot from an Angular injection context. A settled
 * state emits immediately. During startup the observable waits for the first
 * non-initializing signal value and completes. An unavailable state therefore
 * reaches the guard without waiting for a later recovery.
 */
export function resolvedAuthState(): Observable<ResolvedAuthState> {
  const auth = inject(AuthService);
  const state = auth.state();

  if (state.status !== 'initializing') {
    return of(state);
  }

  return toObservable(auth.state).pipe(
    filter((state): state is ResolvedAuthState => state.status !== 'initializing'),
    take(1)
  );
}
