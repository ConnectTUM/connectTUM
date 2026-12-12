import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { resolvedAuthState } from './resolved-auth-state';
import { resolveReturnUrl } from '../return-url';

export const authGuard: CanActivateFn = (_route, routeState) => {
  const router = inject(Router);

  return resolvedAuthState().pipe(map(state => {
    if (state.status === 'authenticated') return true;
    if (state.status === 'unavailable') return false;
    return router.createUrlTree(['/login'], { queryParams: { returnUrl: resolveReturnUrl(routeState.url) } });
  }));
};
