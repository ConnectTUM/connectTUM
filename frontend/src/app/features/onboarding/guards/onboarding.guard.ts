import { computed, inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { CanActivateFn, Router } from '@angular/router';
import { filter, take } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { resolveReturnUrl } from '../../../core/auth/return-url';
import { ProfileService } from '../../profile/data-access/profile.service';
import { ProfileState } from '../../profile/data-access/profile-state';

export function isProfilePending(state: ProfileState): boolean {
  return state.status === 'idle' || state.status === 'loading';
}

function resolveAccess(destination: string, onboarding: boolean) {
  const router = inject(Router);
  const auth = inject(AuthService);
  const profiles = inject(ProfileService);
  const decision = computed(() => {
    const state = auth.state();
    if (state.status === 'initializing') return null;
    if (state.status === 'unavailable') return false;
    if (state.status === 'unauthenticated') {
      return router.createUrlTree(['/login'], { queryParams: { returnUrl: destination } });
    }
    if (state.user.role === 'admin') {
      return onboarding ? router.parseUrl(destination) : true;
    }
    if (isProfilePending(profiles.state())) return null;
    if (profiles.isComplete()) return onboarding ? router.parseUrl(destination) : true;
    return onboarding ? true : router.createUrlTree(['/onboarding'], {
      queryParams: { returnUrl: destination }
    });
  });
  return toObservable(decision).pipe(filter(value => value !== null), take(1));
}

export const profileRequiredGuard: CanActivateFn = (_route, state) =>
  resolveAccess(resolveReturnUrl(state.url), false);

export const onboardingGuard: CanActivateFn = route =>
  resolveAccess(resolveReturnUrl(route.queryParamMap.get('returnUrl')), true);
