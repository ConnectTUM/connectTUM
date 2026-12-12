import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { resolvedAuthState } from './resolved-auth-state';
import { DEFAULT_AUTH_DESTINATION } from '../return-url';

export const guestGuard: CanActivateFn = () => {
  const router = inject(Router);

  return resolvedAuthState().pipe(map(state => {
    return state.status === 'authenticated'
      ? router.parseUrl(DEFAULT_AUTH_DESTINATION)
      : true;
  }));
};
