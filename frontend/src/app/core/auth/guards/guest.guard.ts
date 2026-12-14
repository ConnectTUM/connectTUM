import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { resolvedAuthState } from './resolved-auth-state';
import { DEFAULT_AUTH_DESTINATION } from '../return-url';

/**
 * Allows login, registration and email verification after initialization
 * resolves to either confirmed anonymity or temporary unavailability.
 * An already authenticated user is redirected to study discovery regardless
 * of any incoming `returnUrl`. If authentication returns after a guest
 * page activates, the root can follow its sanitized return destination.
 */
export const guestGuard: CanActivateFn = () => {
  const router = inject(Router);

  return resolvedAuthState().pipe(map(state => {
    return state.status === 'authenticated'
      ? router.parseUrl(DEFAULT_AUTH_DESTINATION)
      : true;
  }));
};
