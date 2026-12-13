import { inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { filter, Observable, of, take } from 'rxjs';
import { AuthService } from '../auth.service';
import { AuthState } from '../auth-state';

export type ResolvedAuthState = Exclude<AuthState, { status: 'initializing' }>;

// Call from an Angular injection context, such as a functional guard.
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
