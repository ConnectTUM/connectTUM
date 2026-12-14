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

/**
 * Accept the origin-relative API root and descendants only if URL
 * normalization keeps them inside that path. The raw check excludes
 * absolute URLs and lookalike prefixes. The synthetic origin lets the
 * normalized check catch path traversal without using the browser location.
 */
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

/** Only this structured 401 signals that obtaining a different bearer may help. */
function isRejectedAccessToken(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    error.status === 401 &&
    getApiErrorCode(error) === 'INVALID_ACCESS_TOKEN'
  );
}

/** Account restrictions terminate local access. Other 403s may be feature-specific. */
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

/** Replace Authorization while retaining the original request's other properties. */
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

/**
 * Resolve a bearer for required API calls, joining session restoration or
 * renewal when needed. Non-API requests and the `none` and `session` modes
 * pass through unchanged, including any explicit Authorization header.
 *
 * A structured INVALID_ACCESS_TOKEN rejection may replay the original
 * request once with a different token in the same local generation. This
 * includes mutations with the same method and body regardless of idempotency.
 * Ownership checks can replace any HTTP failure with a session error.
 */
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

  // Capture ownership before token acquisition can await or replace a session.
  const generation = authService.sessionGeneration;
  const assertCurrent = () =>
    authService.assertProtectedSession(generation);

  return authService.getAccessToken().pipe(
    switchMap((accessToken) => {
      assertCurrent();

      return next(
        attachAccessToken(request, accessToken)
      ).pipe(
        // Check each emitted HTTP event before forwarding it to the caller.
        tap({ next: assertCurrent }),
        catchError((error: unknown) => {
          if (!(error instanceof HttpErrorResponse)) {
            return throwError(() => error);
          }

          // Check that this HTTP error can still trigger recovery for its owner.
          assertCurrent();
          if (isAccountRestriction(error)) {
            authService.invalidateRestrictedSession(generation);
            return throwError(() => error);
          }

          if (!isRejectedAccessToken(error)) {
            return throwError(() => error);
          }

          // A recovery or ownership error propagates in place of the first 401.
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

                    // This handler can invalidate the replacement and ends with the error.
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
