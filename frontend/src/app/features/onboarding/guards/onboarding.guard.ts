import { computed, inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { CanActivateFn, Router } from '@angular/router';
import { filter, take } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { resolveReturnUrl } from '../../../core/auth/return-url';
import { ProfileService } from '../../profile/data-access/profile.service';
import { ProfileState } from '../../profile/data-access/profile-state';

/**
 * Identifies states that defer an access decision. Missing and unavailable
 * profiles can proceed to onboarding so the user can attempt recovery.
 */
export function isProfilePending(state: ProfileState): boolean {
  return state.status === 'idle' || state.status === 'loading';
}

/**
 * Resolves access from auth and profile signals. Return true to activate,
 * false to cancel during session unavailability, or a UrlTree to redirect.
 * The first decision completes the observable. Profile loading is owned by
 * ProfileService, and the root keeps applying access rules after activation.
 *
 * @param destination The validated location to resume after login or onboarding.
 * @param onboarding Whether the attempted route is the onboarding page.
 */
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
    // Administrator access can resolve without waiting for the profile load.
    if (state.user.role === 'admin') {
      return onboarding ? router.parseUrl(destination) : true;
    }
    if (isProfilePending(profiles.state())) return null;
    // Only a ready profile with a true server flag satisfies completion.
    if (profiles.isComplete()) return onboarding ? router.parseUrl(destination) : true;
    return onboarding ? true : router.createUrlTree(['/onboarding'], {
      queryParams: { returnUrl: destination }
    });
  });
  return toObservable(decision).pipe(filter(value => value !== null), take(1));
}

/**
 * Allows administrators and students with confirmed complete profiles into
 * the main feature routes. Other resolved student profile states redirect to
 * onboarding with the sanitized feature URL in `returnUrl`. Backend profile
 * enforcement applies independently to the protected API routes.
 */
export const profileRequiredGuard: CanActivateFn = (_route, state) =>
  resolveAccess(resolveReturnUrl(state.url), false);

/**
 * Admits students with incomplete, missing or unavailable profiles for
 * completion or recovery. A complete student or administrator is redirected
 * to the sanitized `returnUrl`, with study discovery as the fallback.
 * When a profile update confirms completion on the active onboarding page,
 * the root observes the change and resumes that destination.
 *
 * On a direct anonymous visit, the preceding authGuard's login redirect wins.
 * It sanitizes the full `/onboarding` URL and thus falls back to discovery
 * even when onboarding received an allowed nested return destination.
 */
export const onboardingGuard: CanActivateFn = route =>
  resolveAccess(resolveReturnUrl(route.queryParamMap.get('returnUrl')), true);
