import { HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import {
  catchError,
  defer,
  finalize,
  map,
  Observable,
  switchMap,
  throwError,
} from 'rxjs';

import { getApiErrorCode } from '../api/api-error';
import { AuthApiService } from './auth-api.service';
import { AuthError } from './auth-error';
import {
  AuthResponse,
  CurrentUserResponse,
  LoginRequest,
  VerifyEmailRequest,
} from './auth.models';
import {
  isAuthResponse,
  isCurrentUserResponse,
} from './auth-response.validation';
import { AccessToken, AuthState } from './auth-state';

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly authApi = inject(AuthApiService);

  private readonly authState = signal<AuthState>({
    status: 'initializing',
  });

  readonly state = this.authState.asReadonly();

  readonly isAuthenticated = computed(
    () => this.state().status === 'authenticated'
  );

  readonly isInitializing = computed(
    () => this.state().status === 'initializing'
  );

  readonly currentUser = computed<CurrentUserResponse | null>(() => {
    const state = this.state();

    return state.status === 'authenticated'
      ? state.user
      : null;
  });

  readonly isAdmin = computed(
    () => this.currentUser()?.role === 'admin'
  );

  private accessToken: AccessToken | null = null;
  private establishmentInProgress = false;

  login(payload: LoginRequest): Observable<CurrentUserResponse> {
    return this.authenticate(
      () => this.authApi.login(payload)
    );
  }

  verifyEmail(payload: VerifyEmailRequest): Observable<CurrentUserResponse> {
    return this.authenticate(
      () => this.authApi.verifyEmail(payload)
    );
  }

  private authenticate(
    request: () => Observable<AuthResponse>
  ): Observable<CurrentUserResponse> {
    return defer(() => {
      if (this.establishmentInProgress) {
        return throwError(
          () => new AuthError('AUTH_OPERATION_IN_PROGRESS')
        );
      }

      if (this.isAuthenticated()) {
        return throwError(
          () => new AuthError('ALREADY_AUTHENTICATED')
        );
      }

      this.establishmentInProgress = true;

      const requestStartedAt = Date.now();

      return defer(request).pipe(
        switchMap((response) =>
          this.establishSession(response, requestStartedAt)
        ),
        catchError((error: unknown) => {
          this.handleEstablishmentFailure(error);

          return throwError(() => error);
        }),
        finalize(() => {
          this.establishmentInProgress = false;
        })
      );
    });
  }

  private establishSession(
    response: unknown,
    requestStartedAt: number
  ): Observable<CurrentUserResponse> {
    if (!isAuthResponse(response)) {
      return throwError(
        () => new AuthError('INVALID_AUTH_RESPONSE')
      );
    }

    const candidateToken = this.createAccessToken(
      response,
      requestStartedAt
    );

    return this.authApi.getCurrentUser(candidateToken.value).pipe(
      map((user) => {
        if (!isCurrentUserResponse(user)) {
          throw new AuthError('INVALID_CURRENT_USER_RESPONSE');
        }

        if (user.status !== 'active') {
          throw new AuthError('ACCOUNT_NOT_ACTIVE');
        }

        if (candidateToken.expiresAt <= Date.now()) {
          throw new AuthError('ACCESS_TOKEN_EXPIRED');
        }

        this.accessToken = candidateToken;

        this.authState.set({
          status: 'authenticated',
          user,
        });

        return user;
      })
    );
  }

  private createAccessToken(
    response: AuthResponse,
    requestStartedAt: number
  ): AccessToken {
    const lifetime = response.expires_in * 1000;
    const expiresAt = requestStartedAt + lifetime;

    if (
      !Number.isSafeInteger(lifetime) ||
      !Number.isSafeInteger(expiresAt)
    ) {
      throw new AuthError('INVALID_AUTH_RESPONSE');
    }

    if (expiresAt <= Date.now()) {
      throw new AuthError('ACCESS_TOKEN_EXPIRED');
    }

    return {
      value: response.access_token,
      expiresAt,
    };
  }

  private handleEstablishmentFailure(error: unknown): void {
    this.accessToken = null;

    this.authState.set({
      status: this.isDefinitiveAuthenticationFailure(error)
        ? 'unauthenticated'
        : 'unavailable',
    });
  }

  private isDefinitiveAuthenticationFailure(error: unknown): boolean {
    if (error instanceof AuthError) {
      return error.code === 'ACCOUNT_NOT_ACTIVE';
    }

    if (!(error instanceof HttpErrorResponse)) {
      return false;
    }

    const code = getApiErrorCode(error);

    switch (error.status) {
      case 400:
        return code === 'INVALID_VERIFICATION_CODE';

      case 401:
        return (
          code === 'INVALID_CREDENTIALS' ||
          code === 'MISSING_ACCESS_TOKEN' ||
          code === 'INVALID_ACCESS_TOKEN'
        );

      case 403:
        return (
          code === 'ACCOUNT_VERIFICATION_REQUIRED' ||
          code === 'ACCOUNT_BANNED' ||
          code === 'ACCOUNT_SUSPENDED'
        );

      case 422:
        return true;

      default:
        return false;
    }
  }
}
