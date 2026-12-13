import { HttpErrorResponse } from '@angular/common/http';
import {
  computed,
  DestroyRef,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import {
  catchError,
  defer,
  finalize,
  map,
  Observable,
  of,
  shareReplay,
  Subject,
  take,
  switchMap,
  tap,
  throwError,
} from 'rxjs';

import {
  getApiErrorCode,
  getRetryAfterSeconds,
} from '../api/api-error';
import { AuthApiService } from './auth-api.service';
import { AuthError } from './auth-error';
import { AuthPendingLogout } from './auth-pending-logout';
import { AuthSessionCoordinator } from './auth-session-coordinator';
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

type InteractiveAuthenticationStage = 'login' | 'verification';

type AuthenticationStage =
  | InteractiveAuthenticationStage
  | 'refresh'
  | 'session-response'
  | 'current-user';

const MAX_REFRESH_MARGIN_MS = 60_000;
const REFRESH_MARGIN_RATIO = 0.1;
const REFRESH_RETRY_COOLDOWN_MS = 30_000;

const MAX_TIMER_DELAY_MS = 2_147_483_647;
const MIN_AUTOMATIC_REFRESH_DELAY_MS = 1_000;

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly authApi = inject(AuthApiService);
  private readonly pendingLogout = inject(AuthPendingLogout);
  private readonly coordinator = inject(AuthSessionCoordinator);
  private readonly destroyRef = inject(DestroyRef);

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

  private intentionalLogout = false;

  get wasIntentionalLogout(): boolean {
    return this.intentionalLogout;
  }

  requestLogout(): void {
    if (!this.isAuthenticated()) return;

    this.logout().subscribe({
      error: () => {
        // Failed logout cleanup remains pending for subsequent recovery.
      }
    });
  }

  private generation = 0;
  private sessionUserId: string | null = null;

  get sessionGeneration(): number {
    return this.generation;
  }

  assertSessionGeneration(generation: number): void {
    if (this.destroyed || generation !== this.generation) {
      throw new AuthError('SESSION_SUPERSEDED');
    }
  }

  assertProtectedSession(generation: number): void {
    this.assertSessionGeneration(generation);
    this.assertNoPendingLogout();
  }

  invalidateRestrictedSession(generation: number): void {
    this.assertProtectedSession(generation);
    this.reconciliationPending = false;
    this.clearSession();
  }

  private accessToken: AccessToken | null = null;
  private rejectedAccessToken: string | null = null;

  private establishmentInProgress = false;

  private readonly operationReleased = new Subject<void>();
  private logout$: Observable<void> | null = null;

  private restoration$: Observable<void> | null = null;
  private refresh$: Observable<string> | null = null;

  private refreshRetryAt = 0;
  private manualRefreshRetryAt = 0;
  private refreshBlocked = false;

  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private expirationTimer: ReturnType<typeof setTimeout> | null = null;

  private destroyed = false;
  private reconciliationPending = false;
  private reconciliationScheduled = false;

  constructor() {
    const events = this.coordinator.events$.subscribe(() => {
      if (this.destroyed) {
        return;
      }

      this.clearSession();

      if (this.hasPendingLogout()) {
        this.reconciliationPending = false;
        return;
      }

      this.authState.set({ status: 'unavailable' });
      this.reconciliationPending = true;
      this.scheduleReconciliation();
    });

    this.destroyRef.onDestroy(() => {
      events.unsubscribe();
      this.destroyed = true;
      this.generation++;

      this.clearSessionTimers();
    });
  }

  login(payload: LoginRequest): Observable<CurrentUserResponse> {
    return this.authenticate(
      () => this.authApi.login(payload),
      'login'
    );
  }

  verifyEmail(payload: VerifyEmailRequest): Observable<CurrentUserResponse> {
    return this.authenticate(
      () => this.authApi.verifyEmail(payload),
      'verification'
    );
  }

  hasPendingLogout(): boolean {
    return this.pendingLogout.isPending();
  }

  logout(): Observable<void> {
    return defer(() => {
      this.assertSessionGeneration(this.generation);

      if (this.logout$ !== null) {
        return this.logout$;
      }

      const token = this.accessToken?.value ?? null;

      this.pendingLogout.markPending();
      this.intentionalLogout = true;
      this.clearSession();
      this.reconciliationPending = false;
      this.coordinator.publish('session-ended');

      return this.startLogoutCleanup(token);
    });
  }

  retryPendingLogout(): Observable<void> {
    return defer(() => {
      this.assertSessionGeneration(this.generation);

      if (this.logout$ !== null) {
        return this.logout$;
      }

      if (!this.hasPendingLogout()) {
        return of(undefined);
      }

      const token = this.accessToken?.value ?? null;
      this.clearSession();
      this.reconciliationPending = false;

      return this.startLogoutCleanup(token);
    });
  }

  private startLogoutCleanup(token: string | null): Observable<void> {
    const ready$ = this.establishmentInProgress
      ? this.operationReleased.pipe(take(1))
      : of(undefined);

    const release = () => {
      this.logout$ = null;
      this.scheduleReconciliation();
    };

    this.logout$ = ready$.pipe(
      switchMap(() => this.coordinator.runExclusive(
        () => this.cleanupPendingLogout(token)
      )),
      tap({ next: release, error: release }),
      shareReplay({ bufferSize: 1, refCount: false })
    );

    return this.logout$;
  }

  private cleanupPendingLogout(token: string | null): Observable<void> {
    return defer(() => {
      const marker = this.pendingLogout.getMarker();

      if (marker === null) {
        return of(undefined);
      }

      return this.authApi.logout(token).pipe(
        tap(() => {
          this.pendingLogout.clear(marker);

          if (this.hasPendingLogout()) {
            throw new AuthError('SESSION_UNAVAILABLE');
          }
        }),
        map(() => undefined)
      );
    });
  }

  private assertNoPendingLogout(): void {
    if (this.hasPendingLogout() || this.logout$ !== null) {
      this.clearSession();
      throw new AuthError('AUTHENTICATION_REQUIRED');
    }
  }

  recoverSession(
    online = true,
    mode: 'automatic' | 'manual' = 'automatic'
  ): Observable<void> {
    return defer(() => {
      this.assertSessionGeneration(this.generation);

      if (this.hasPendingLogout() || this.logout$ !== null) {
        if (online) {
          return this.retryPendingLogout();
        }

        if (this.state().status !== 'unauthenticated') {
          this.clearSession();
        }

        return of(undefined);
      }

      this.markExpiredSessionUnavailable();

      const status = this.state().status;
      const manual = mode === 'manual' && status === 'unavailable';

      if (!online || this.establishmentInProgress) {
        return of(undefined);
      }

      const restriction = this.getRefreshRestriction(manual);

      if (restriction !== null) {
        return manual
          ? throwError(() => restriction)
          : of(undefined);
      }

      if (status === 'initializing' || status === 'unavailable') {
        return this.restoreSessionInternal(manual);
      }

      if (status === 'authenticated') {
        const token = this.accessToken;

        if (token !== null && token.refreshAt <= Date.now()) {
          return this.refreshAccessToken().pipe(
            map(() => undefined)
          );
        }

        this.scheduleSessionTimers();
      }

      return of(undefined);
    });
  }

  restoreSession(): Observable<void> {
    return this.restoreSessionInternal(false);
  }

  private restoreSessionInternal(manual: boolean): Observable<void> {
    return defer(() => {
      this.assertSessionGeneration(this.generation);

      if (this.hasPendingLogout() || this.logout$ !== null) {
        return this.retryPendingLogout().pipe(
          catchError(() => of(undefined))
        );
      }

      if (this.restoration$ !== null) {
        return this.restoration$;
      }

      const status = this.state().status;

      if (
        status === 'authenticated' ||
        status === 'unauthenticated'
      ) {
        return of(undefined);
      }

      if (this.establishmentInProgress) {
        return throwError(
          () => new AuthError('AUTH_OPERATION_IN_PROGRESS')
        );
      }

      const restriction = this.getRefreshRestriction(manual && status === 'unavailable');

      if (restriction !== null) {
        return throwError(() => restriction);
      }

      this.reconciliationPending = false;
      const generation = this.generation;

      const releaseOperation = this.beginOperation(() => {
        this.restoration$ = null;
      });

      this.authState.set({
        status: 'initializing',
      });

      let requestStartedAt = 0;

      let stage: AuthenticationStage = 'refresh';

      this.restoration$ = this.coordinator.runExclusive(() => {
        this.assertSessionGeneration(generation);
        this.assertNoPendingLogout();
        requestStartedAt = Date.now();

        return this.authApi.refresh().pipe(
          switchMap((response) => {
            stage = 'session-response';

            return this.establishSession(
              response,
              requestStartedAt,
              generation,
              () => {
                stage = 'current-user';
              }
            );
          })
        );
      }).pipe(
        map(() => undefined),
        catchError((error: unknown) => {
          if (this.destroyed || generation !== this.generation) {
            return of(undefined);
          }

          this.handleRefreshFailure(error, stage);

          return of(undefined);
        }),
        tap({
          next: releaseOperation,
          error: releaseOperation,
        }),
        finalize(releaseOperation),
        shareReplay({
          bufferSize: 1,
          refCount: false,
        })
      );

      return this.restoration$;
    });
  }

  getAccessToken(): Observable<string> {
    return defer(() => {
      this.assertSessionGeneration(this.generation);
      this.assertNoPendingLogout();

      const generation = this.generation;

      if (this.refresh$ !== null) {
        return this.refresh$.pipe(
          catchError((error: unknown) =>
            this.useValidTokenOrThrow(error, generation)
          ),
          tap(() => this.assertSessionGeneration(generation))
        );
      }

      const status = this.state().status;

      if (
        status === 'initializing' ||
        status === 'unavailable'
      ) {
        return this.restoreSession().pipe(
          switchMap(() => this.requireValidAccessToken()),
          tap(() => this.assertSessionGeneration(generation))
        );
      }

      if (status !== 'authenticated') {
        return throwError(
          () => new AuthError('AUTHENTICATION_REQUIRED')
        );
      }

      const token = this.accessToken;
      const now = Date.now();

      if (
        token !== null &&
        token.expiresAt > now &&
        token.refreshAt > now
      ) {
        return of(token.value);
      }

      return this.refreshAccessToken().pipe(
        catchError((error: unknown) =>
          this.useValidTokenOrThrow(error, generation)
        ),
        tap(() => this.assertSessionGeneration(generation))
      );
    });
  }

  recoverRejectedAccessToken(
    rejectedToken: string
  ): Observable<string> {
    return defer(() => {
      this.assertSessionGeneration(this.generation);
      this.assertNoPendingLogout();

      this.invalidateRejectedAccessToken(rejectedToken);

      const token = this.accessToken;

      if (
        this.refresh$ === null &&
        token !== null &&
        token.value !== rejectedToken &&
        this.hasValidAccessToken()
      ) {
        return of(token.value);
      }

      return this.getAccessToken().pipe(
        switchMap((token) => {
          if (token === rejectedToken) {
            this.invalidateRejectedAccessToken(token);

            return throwError(
              () => new AuthError('SESSION_UNAVAILABLE')
            );
          }

          return of(token);
        })
      );
    });
  }

  invalidateRejectedAccessToken(rejectedToken: string): void {
    if (this.destroyed || this.accessToken?.value !== rejectedToken) {
      return;
    }

    this.rejectedAccessToken = rejectedToken;
    this.accessToken = null;

    this.clearSessionTimers();

    this.authState.set({
      status: 'unavailable',
    });
  }

  refreshAccessToken(): Observable<string> {
    return defer(() => {
      this.assertSessionGeneration(this.generation);
      this.assertNoPendingLogout();

      if (this.refresh$ !== null) {
        return this.refresh$;
      }

      if (this.establishmentInProgress) {
        return throwError(
          () => new AuthError('AUTH_OPERATION_IN_PROGRESS')
        );
      }

      if (!this.isAuthenticated()) {
        return throwError(
          () => this.createSessionError()
        );
      }

      const restriction = this.getRefreshRestriction();

      if (restriction !== null) {
        this.markExpiredSessionUnavailable();

        return throwError(() => restriction);
      }

      const generation = this.generation;

      const releaseOperation = this.beginOperation(() => {
        this.refresh$ = null;
      });

      let requestStartedAt = 0;

      let stage: AuthenticationStage = 'refresh';

      this.refresh$ = this.coordinator.runExclusive(() => {
        this.assertSessionGeneration(generation);
        this.assertNoPendingLogout();
        requestStartedAt = Date.now();

        return this.authApi.refresh().pipe(
          switchMap((response) => {
            stage = 'session-response';

            return this.establishSession(
              response,
              requestStartedAt,
              generation,
              () => {
                stage = 'current-user';
              }
            );
          }),
          catchError((error: unknown) => {
            if (
              !this.destroyed &&
              generation === this.generation &&
              this.isDefinitiveAuthenticationFailure(error, stage)
            ) {
              this.coordinator.publish('session-ended');
            }

            return throwError(() => error);
          })
        );
      }).pipe(
        switchMap(() => {
          this.assertNoPendingLogout();
          return this.requireValidAccessToken();
        }),
        catchError((error: unknown) => {
          this.assertSessionGeneration(generation);
          this.handleRefreshFailure(error, stage);

          return throwError(() => error);
        }),
        tap({
          next: releaseOperation,
          error: releaseOperation,
        }),
        finalize(releaseOperation),
        shareReplay({
          bufferSize: 1,
          refCount: false,
        })
      );

      return this.refresh$;
    });
  }

  private authenticate(
    request: () => Observable<AuthResponse>,
    initialStage: InteractiveAuthenticationStage
  ): Observable<CurrentUserResponse> {
    return defer(() => {
      this.assertSessionGeneration(this.generation);

      if (this.establishmentInProgress || this.logout$ !== null) {
        return throwError(
          () => new AuthError('AUTH_OPERATION_IN_PROGRESS')
        );
      }

      if (this.isAuthenticated()) {
        return throwError(
          () => new AuthError('ALREADY_AUTHENTICATED')
        );
      }

      this.generation++;
      this.sessionUserId = null;
      this.rejectedAccessToken = null;
      const generation = this.generation;

      const releaseOperation = this.beginOperation();

      let requestStartedAt = 0;

      let stage: AuthenticationStage = initialStage;

      return this.coordinator.runExclusive(() => {
        this.assertSessionGeneration(generation);
        return this.cleanupPendingLogout(null).pipe(
          switchMap(() => {
            this.assertSessionGeneration(generation);
            this.assertNoPendingLogout();
            requestStartedAt = Date.now();
            return request();
          }),
          switchMap((response) => {
            stage = 'session-response';

            return this.establishSession(
              response,
              requestStartedAt,
              generation,
              () => {
                stage = 'current-user';
              }
            );
          }),
          tap(() => this.coordinator.publish('session-established'))
        );
      }).pipe(
        tap(() => this.assertSessionGeneration(generation)),
        catchError((error: unknown) => {
          this.assertSessionGeneration(generation);
          this.handleInteractiveFailure(error, stage);

          return throwError(() => error);
        }),
        tap({
          next: releaseOperation,
          error: releaseOperation,
        }),
        finalize(releaseOperation),
        shareReplay({
          bufferSize: 1,
          refCount: false,
        })
      );
    });
  }

  private beginOperation(
    onRelease?: () => void
  ): () => void {
    this.establishmentInProgress = true;

    this.clearRefreshTimer();

    let released = false;

    return () => {
      if (released) {
        return;
      }

      released = true;

      this.establishmentInProgress = false;

      onRelease?.();

      this.scheduleSessionTimers();
      this.operationReleased.next();
      this.scheduleReconciliation();
    };
  }

  private scheduleReconciliation(): void {
    if (
      this.destroyed ||
      !this.reconciliationPending ||
      this.establishmentInProgress ||
      this.logout$ !== null ||
      this.reconciliationScheduled
    ) {
      return;
    }

    this.reconciliationScheduled = true;

    queueMicrotask(() => {
      this.reconciliationScheduled = false;

      if (
        this.destroyed ||
        !this.reconciliationPending ||
        this.establishmentInProgress ||
        this.logout$ !== null
      ) {
        return;
      }

      this.reconciliationPending = false;

      this.restoreSession().subscribe({
        error: () => {
          // Restoration owns authentication failure handling.
        },
      });
    });
  }

  private establishSession(
    response: unknown,
    requestStartedAt: number,
    generation: number,
    onCurrentUserRequest: () => void
  ): Observable<CurrentUserResponse> {
    this.assertSessionGeneration(generation);
    this.assertNoPendingLogout();

    if (!isAuthResponse(response)) {
      return throwError(
        () => new AuthError('INVALID_AUTH_RESPONSE')
      );
    }

    const candidateToken = this.createAccessToken(
      response,
      requestStartedAt
    );

    if (candidateToken.value === this.rejectedAccessToken) {
      return throwError(
        () => new AuthError('SESSION_UNAVAILABLE')
      );
    }

    onCurrentUserRequest();

    return this.authApi.getCurrentUser(candidateToken.value).pipe(
      map((user) => {
        this.assertSessionGeneration(generation);
        this.assertNoPendingLogout();

        if (!isCurrentUserResponse(user)) {
          throw new AuthError('INVALID_CURRENT_USER_RESPONSE');
        }

        if (user.status !== 'active') {
          throw new AuthError('ACCOUNT_NOT_ACTIVE');
        }

        if (candidateToken.expiresAt <= Date.now()) {
          throw new AuthError('ACCESS_TOKEN_EXPIRED');
        }

        if (candidateToken.value === this.rejectedAccessToken) {
          throw new AuthError('SESSION_UNAVAILABLE');
        }

        if (
          this.sessionUserId !== null &&
          this.sessionUserId !== user.id
        ) {
          this.generation++;
          this.rejectedAccessToken = null;
        }

        this.sessionUserId = user.id;
        this.accessToken = candidateToken;

        this.resetRefreshRestrictions();

        this.intentionalLogout = false;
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

    const refreshMargin = Math.min(
      MAX_REFRESH_MARGIN_MS,
      Math.floor(lifetime * REFRESH_MARGIN_RATIO)
    );

    return {
      value: response.access_token,
      expiresAt,
      refreshAt: expiresAt - refreshMargin,
    };
  }

  private hasValidAccessToken(): boolean {
    return (
      this.isAuthenticated() &&
      this.accessToken !== null &&
      this.accessToken.expiresAt > Date.now()
    );
  }

  private requireValidAccessToken(): Observable<string> {
    return defer(() => {
      const token = this.accessToken;

      if (
        this.isAuthenticated() &&
        token !== null &&
        token.expiresAt > Date.now()
      ) {
        return of(token.value);
      }

      if (this.isAuthenticated()) {
        this.markExpiredSessionUnavailable();

        return throwError(
          () => new AuthError('ACCESS_TOKEN_EXPIRED')
        );
      }

      return throwError(
        () => this.createSessionError()
      );
    });
  }

  private useValidTokenOrThrow(
    error: unknown,
    generation: number
  ): Observable<string> {
    return defer(() => {
      if (this.destroyed || generation !== this.generation) {
        return throwError(() => error);
      }

      const token = this.accessToken;

      if (
        this.isAuthenticated() &&
        token !== null &&
        token.expiresAt > Date.now()
      ) {
        return of(token.value);
      }

      this.markExpiredSessionUnavailable();

      return throwError(() => error);
    });
  }

  private createSessionError(): AuthError {
    const status = this.state().status;

    return new AuthError(
      status === 'initializing' ||
      status === 'unavailable'
        ? 'SESSION_UNAVAILABLE'
        : 'AUTHENTICATION_REQUIRED'
    );
  }

  private markExpiredSessionUnavailable(): void {
    if (
      this.isAuthenticated() &&
      !this.hasValidAccessToken()
    ) {
      this.accessToken = null;

      this.clearSessionTimers();

      this.authState.set({
        status: 'unavailable',
      });
    }
  }

  private scheduleSessionTimers(): void {
    this.clearSessionTimers();

    if (this.destroyed || !this.isAuthenticated()) {
      return;
    }

    const token = this.accessToken;

    if (
      token === null ||
      token.expiresAt <= Date.now()
    ) {
      this.markExpiredSessionUnavailable();

      return;
    }

    this.scheduleExpirationTimer(token);
    this.scheduleRefreshTimer(token);
  }

  private scheduleExpirationTimer(
    token: AccessToken
  ): void {
    this.clearExpirationTimer();

    if (
      this.destroyed ||
      this.accessToken !== token ||
      !this.isAuthenticated()
    ) {
      return;
    }

    const remainingLifetime = token.expiresAt - Date.now();

    if (remainingLifetime <= 0) {
      this.markExpiredSessionUnavailable();

      return;
    }

    const delay = Math.min(
      remainingLifetime,
      MAX_TIMER_DELAY_MS
    );

    this.expirationTimer = setTimeout(() => {
      this.expirationTimer = null;

      if (
        this.destroyed ||
        this.accessToken !== token
      ) {
        return;
      }

      if (token.expiresAt <= Date.now()) {
        this.markExpiredSessionUnavailable();

        return;
      }

      this.scheduleExpirationTimer(token);
    }, delay);
  }

  private scheduleRefreshTimer(
    token: AccessToken
  ): void {
    this.clearRefreshTimer();

    if (
      this.destroyed ||
      this.establishmentInProgress ||
      this.refreshBlocked ||
      !this.isAuthenticated() ||
      this.accessToken !== token
    ) {
      return;
    }

    const now = Date.now();

    const nextRefreshAt = Math.max(
      token.refreshAt,
      this.refreshRetryAt,
      now + MIN_AUTOMATIC_REFRESH_DELAY_MS
    );

    if (nextRefreshAt >= token.expiresAt) {
      return;
    }

    const delay = Math.min(
      nextRefreshAt - now,
      MAX_TIMER_DELAY_MS
    );

    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;

      if (
        this.destroyed ||
        this.accessToken !== token ||
        !this.isAuthenticated()
      ) {
        return;
      }

      if (token.expiresAt <= Date.now()) {
        this.markExpiredSessionUnavailable();

        return;
      }

      if (
        this.establishmentInProgress ||
        this.refreshBlocked
      ) {
        return;
      }

      const eligibleAt = Math.max(
        token.refreshAt,
        this.refreshRetryAt
      );

      if (Date.now() < eligibleAt) {
        this.scheduleRefreshTimer(token);

        return;
      }

      this.refreshAccessToken().subscribe({
        error: () => {
          // Failure handling and rescheduling are performed
          // by the refresh operation itself.
        },
      });
    }, delay);
  }

  private clearRefreshTimer(): void {
    if (this.refreshTimer !== null) {
      clearTimeout(this.refreshTimer);

      this.refreshTimer = null;
    }
  }

  private clearExpirationTimer(): void {
    if (this.expirationTimer !== null) {
      clearTimeout(this.expirationTimer);

      this.expirationTimer = null;
    }
  }

  private clearSessionTimers(): void {
    this.clearRefreshTimer();
    this.clearExpirationTimer();
  }

  private getRefreshRestriction(manual = false): AuthError | null {
    if (this.refreshBlocked) {
      return new AuthError('REFRESH_BLOCKED');
    }

    if (Date.now() < (manual ? this.manualRefreshRetryAt : this.refreshRetryAt)) {
      return new AuthError('REFRESH_COOLDOWN_ACTIVE');
    }

    return null;
  }

  private resetRefreshRestrictions(): void {
    this.refreshRetryAt = 0;
    this.manualRefreshRetryAt = 0;
    this.refreshBlocked = false;
  }

  private applyRefreshRestriction(
    error: unknown,
    stage: AuthenticationStage
  ): void {
    if (
      stage === 'refresh' &&
      error instanceof HttpErrorResponse &&
      error.status === 403 &&
      getApiErrorCode(error) === 'UNTRUSTED_ORIGIN'
    ) {
      this.refreshBlocked = true;

      return;
    }

    const retryAfterSeconds = getRetryAfterSeconds(error);
    const now = Date.now();

    const maximumDelay = Math.max(
      0,
      Number.MAX_SAFE_INTEGER - now
    );

    const serverDelay = retryAfterSeconds === null
      ? 0
      : retryAfterSeconds > maximumDelay / 1000
        ? maximumDelay
        : retryAfterSeconds * 1000;

    const delay = Math.min(
      maximumDelay,
      Math.max(
        REFRESH_RETRY_COOLDOWN_MS,
        serverDelay
      )
    );

    this.refreshRetryAt = Math.max(
      this.refreshRetryAt,
      now + delay
    );

    // A rate-limit response without a usable Retry-After still
    // needs a minimum cooldown for manual recovery.
    const manualDelay = error instanceof HttpErrorResponse &&
    error.status === 429 && retryAfterSeconds === null
      ? delay
      : serverDelay;

    this.manualRefreshRetryAt = Math.max(
      this.manualRefreshRetryAt,
      now + manualDelay
    );
  }

  private clearSession(): void {
    this.generation++;
    this.sessionUserId = null;
    this.rejectedAccessToken = null;
    this.accessToken = null;

    this.clearSessionTimers();
    this.resetRefreshRestrictions();

    this.authState.set({
      status: 'unauthenticated',
    });
  }

  private handleRefreshFailure(
    error: unknown,
    stage: AuthenticationStage
  ): void {
    if (this.isDefinitiveAuthenticationFailure(error, stage)) {
      this.clearSession();

      return;
    }

    this.applyRefreshRestriction(error, stage);

    if (this.hasValidAccessToken()) {
      return;
    }

    this.accessToken = null;

    this.clearSessionTimers();

    this.authState.set({
      status: 'unavailable',
    });
  }

  private handleInteractiveFailure(
    error: unknown,
    stage: AuthenticationStage
  ): void {
    this.accessToken = null;

    this.clearSessionTimers();

    if (this.hasPendingLogout()) {
      this.clearSession();
      return;
    }

    if (this.isDefinitiveAuthenticationFailure(error, stage)) {
      this.clearSession();

      return;
    }

    if (
      this.isInteractiveRequestStage(stage) &&
      error instanceof HttpErrorResponse &&
      error.status === 429 &&
      getApiErrorCode(error) === 'AUTH_RATE_LIMITED' &&
      this.state().status === 'unauthenticated'
    ) {
      return;
    }

    this.authState.set({
      status: 'unavailable',
    });
  }

  private isInteractiveRequestStage(
    stage: AuthenticationStage
  ): boolean {
    return stage === 'login' || stage === 'verification';
  }

  private isDefinitiveAuthenticationFailure(
    error: unknown,
    stage: AuthenticationStage
  ): boolean {
    if (error instanceof AuthError) {
      return (
        stage === 'current-user' &&
        error.code === 'ACCOUNT_NOT_ACTIVE'
      );
    }

    if (!(error instanceof HttpErrorResponse)) {
      return false;
    }

    const code = getApiErrorCode(error);

    switch (error.status) {
      case 400:
        return (
          stage === 'verification' &&
          code === 'INVALID_VERIFICATION_CODE'
        );

      case 401:
        return (
          (
            stage === 'login' &&
            code === 'INVALID_CREDENTIALS'
          ) ||
          (
            stage === 'refresh' &&
            (
              code === 'MISSING_REFRESH_TOKEN' ||
              code === 'INVALID_REFRESH_TOKEN'
            )
          )
        );

      case 403:
        return (
          stage !== 'session-response' &&
          (
            code === 'ACCOUNT_VERIFICATION_REQUIRED' ||
            code === 'ACCOUNT_BANNED' ||
            code === 'ACCOUNT_SUSPENDED'
          )
        );

      case 422:
        return this.isInteractiveRequestStage(stage);

      default:
        return false;
    }
  }
}
