import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { resolvedAuthState } from './resolved-auth-state';
import { resolveReturnUrl } from '../return-url';

/**
 * Requires an authenticated session of either role after initialization settles.
 * A confirmed anonymous state returns a login UrlTree with the sanitized
 * requested URL in `returnUrl`. Temporary unavailability returns false so
 * the root can retain the canceled destination for session recovery.
 *
 * On routes that pair this guard with an onboarding or profile guard, Angular
 * may evaluate both concurrently. The first entry in `canActivate` has
 * decision priority, so this guard's cancellation or redirect takes precedence.
 * The root observes committed route metadata after activation. It can hide
 * the current viewport during session loss and re-enter through guards if a
 * different account takes over. The API authorizes requests independently.
 */
export const authGuard: CanActivateFn = (_route, routeState) => {
  const router = inject(Router);

  return resolvedAuthState().pipe(map(state => {
    if (state.status === 'authenticated') return true;
    if (state.status === 'unavailable') return false;
    return router.createUrlTree(['/login'], { queryParams: { returnUrl: resolveReturnUrl(routeState.url) } });
  }));
};
