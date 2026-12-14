import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { resolvedAuthState } from './resolved-auth-state';
import { DEFAULT_AUTH_DESTINATION, resolveReturnUrl } from '../return-url';

/**
 * Gates administrator routes using the resolved account role. Administrators
 * proceed regardless of profile state. Authenticated students receive the
 * default discovery UrlTree, and confirmed anonymous users receive a login
 * UrlTree with a sanitized return destination. Temporary session
 * unavailability cancels navigation for root-level recovery.
 */
export const adminGuard: CanActivateFn = (_route, routeState) => {
  const router = inject(Router);

  return resolvedAuthState().pipe(map(state => {
    if (state.status === 'unavailable') return false;
    if (state.status === 'unauthenticated') {
      return router.createUrlTree(['/login'], { queryParams: { returnUrl: resolveReturnUrl(routeState.url) } });
    }
    return state.user.role === 'admin' ? true : router.parseUrl(DEFAULT_AUTH_DESTINATION);
  }));
};
