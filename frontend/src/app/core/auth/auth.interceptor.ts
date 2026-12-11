import {
  HttpErrorResponse,
  HttpInterceptorFn,
  HttpRequest,
} from '@angular/common/http';
import { inject } from '@angular/core';
import {
  catchError,
  switchMap,
  tap,
  throwError,
} from 'rxjs';

import { API_BASE_URL } from '../api/api.config';
import { AUTH_MODE } from '../api/api-context';
import { getApiErrorCode } from '../api/api-error';
import { AuthService } from './auth.service';

function isApiRequest(url: string): boolean {
  const path = url.split(/[?#]/, 1)[0];

  if (
    path !== API_BASE_URL &&
    !path.startsWith(`${API_BASE_URL}/`)
  ) {
    return false;
  }

  try {
    const baseOrigin = 'https://connecttum.invalid';
    const normalizedUrl = new URL(url, baseOrigin);

    return (
      normalizedUrl.origin === baseOrigin &&
      (
        normalizedUrl.pathname === API_BASE_URL ||
        normalizedUrl.pathname.startsWith(`${API_BASE_URL}/`)
      )
    );
  } catch {
    return false;
  }
}

function isRejectedAccessToken(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    error.status === 401 &&
    getApiErrorCode(error) === 'INVALID_ACCESS_TOKEN'
  );
}

function isAccountRestriction(error: unknown): boolean {
  if (!(error instanceof HttpErrorResponse) || error.status !== 403) {
    return false;
  }

  const code = getApiErrorCode(error);

  return (
    code === 'ACCOUNT_VERIFICATION_REQUIRED' ||
    code === 'ACCOUNT_BANNED' ||
    code === 'ACCOUNT_SUSPENDED'
  );
}

function attachAccessToken(
  request: HttpRequest<unknown>,
  accessToken: string
): HttpRequest<unknown> {
  return request.clone({
    setHeaders: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
}

export const authInterceptor: HttpInterceptorFn = (
  request,
  next
) => {
  if (
    !isApiRequest(request.url) ||
    request.context.get(AUTH_MODE) !== 'required'
  ) {
    return next(request);
  }

  const authService = inject(AuthService);

  const generation = authService.sessionGeneration;
  const assertCurrent = () =>
    authService.assertProtectedSession(generation);

  return authService.getAccessToken().pipe(
    switchMap((accessToken) => {
      assertCurrent();

      return next(
        attachAccessToken(request, accessToken)
      ).pipe(
        tap({ next: assertCurrent }),
        catchError((error: unknown) => {
          if (!(error instanceof HttpErrorResponse)) {
            return throwError(() => error);
          }

          assertCurrent();
          if (isAccountRestriction(error)) {
            authService.invalidateRestrictedSession(generation);
            return throwError(() => error);
          }

          if (!isRejectedAccessToken(error)) {
            return throwError(() => error);
          }

          return authService
            .recoverRejectedAccessToken(accessToken)
            .pipe(
              switchMap((replacementToken) => {
                assertCurrent();

                return next(
                  attachAccessToken(request, replacementToken)
                ).pipe(
                  tap({ next: assertCurrent }),
                  catchError((retryError: unknown) => {
                    if (!(retryError instanceof HttpErrorResponse)) {
                      return throwError(() => retryError);
                    }

                    assertCurrent();
                    if (isAccountRestriction(retryError)) {
                      authService.invalidateRestrictedSession(generation);
                    } else if (isRejectedAccessToken(retryError)) {
                      authService.invalidateRejectedAccessToken(
                        replacementToken
                      );
                    }

                    return throwError(() => retryError);
                  })
                );
              })
            );
        })
      );
    })
  );
};
