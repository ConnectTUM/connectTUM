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

/** User-submitted requests that can establish or replace a browser session. */
type InteractiveAuthenticationStage = 'login' | 'verification';

/** Failure classification depends on which request or validation step failed. */
type AuthenticationStage =
  | InteractiveAuthenticationStage
  | 'refresh'
  | 'session-response'
  | 'current-user';

/** Renew 10% of the lifetime early, capped at one minute. */
const MAX_REFRESH_MARGIN_MS = 60_000;
const REFRESH_MARGIN_RATIO = 0.1;

/** Minimum automatic cooldown for failures that leave renewal eligible. */
const REFRESH_RETRY_COOLDOWN_MS = 30_000;

/** Browser timer limit. More distant deadlines are checked in increments. */
const MAX_TIMER_DELAY_MS = 2_147_483_647;

/** Prevents immediate renewal loops when newly accepted tokens are already due. */
const MIN_AUTOMATIC_REFRESH_DELAY_MS = 1_000;

/**
 * Owns this application's authentication snapshot and in-memory bearer.
 * The browser carries the HttpOnly refresh cookie set by the auth API.
 * Bootstrap restores from that cookie. Every establishment resolves the
 * candidate bearer's current user before publishing it for protected calls.
 *
 * A local generation identifies the session owner across asynchronous
 * boundaries. Interactive establishment, local clears, and a different
 * resolved account advance it. Same-user renewal preserves it so callers
 * can continue using results that still belong to that session.
 */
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

  /** Read-only snapshot for navigation and account-dependent state. */
  readonly state = this.authState.asReadonly();

  /** Snapshot status. Token lookup separately checks expiry and pending logout. */
  readonly isAuthenticated = computed(
    () => this.state().status === 'authenticated'
  );

  readonly isInitializing = computed(
    () => this.state().status === 'initializing'
  );

  /** Identity exposed only while the local snapshot is authenticated. */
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

  /** Local logout intent used by navigation. Successful establishment resets it. */
  get wasIntentionalLogout(): boolean {
    return this.intentionalLogout;
  }

  /** Start UI-triggered logout for an authenticated snapshot. Recovery owns failed cleanup. */
  requestLogout(): void {
    if (!this.isAuthenticated()) return;

    this.logout().subscribe({
      error: () => {
        // Failed logout cleanup remains pending for subsequent recovery.
      }
    });
  }

  private generation = 0;

  /** Last accepted owner, retained through unavailability for comparison during recovery. */
  private sessionUserId: string | null = null;

  /** Local generation to capture before work that can outlive a session. */
  get sessionGeneration(): number {
    return this.generation;
  }

  /**
   * Prevent work captured under a previous owner from updating or using the session.
   * @throws AuthError with SESSION_SUPERSEDED after owner change or destruction.
   */
  assertSessionGeneration(generation: number): void {
    if (this.destroyed || generation !== this.generation) {
      throw new AuthError('SESSION_SUPERSEDED');
    }
  }

  /**
   * Verify local ownership and check shared logout intent, which can be
   * visible in storage before its broadcast arrives.
   * @throws AuthError for obsolete ownership or pending logout.
   */
  assertProtectedSession(generation: number): void {
    this.assertSessionGeneration(generation);
    this.assertNoPendingLogout();
  }

  /** End local access for the owner whose protected request reported an account restriction. */
  invalidateRestrictedSession(generation: number): void {
    this.assertProtectedSession(generation);
    this.reconciliationPending = false;
    this.clearSession();
  }

  private accessToken: AccessToken | null = null;

  /** Prevents a refresh response from reinstating the bearer known to have been rejected. */
  private rejectedAccessToken: string | null = null;

  private establishmentInProgress = false;

  /** Wakes logout cleanup after this tab's active establishment settles. */
  private readonly operationReleased = new Subject<void>();
  private logout$: Observable<void> | null = null;

  /** In-flight restoration exposed to concurrent subscribers until release. */
  private restoration$: Observable<void> | null = null;

  /** In-flight renewal exposed to concurrent subscribers until release. */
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
    // Both messages invalidate the local generation. Delivery can lag behind
    // a newer cookie, so the message type alone cannot determine current access.
    const events = this.coordinator.events$.subscribe(() => {
      if (this.destroyed) {
        return;
      }

      this.clearSession();

      if (this.hasPendingLogout()) {
        // Keep local access cleared while the originating logout can still be in flight.
        this.reconciliationPending = false;
        return;
      }

      // Re-read the shared cookie through restoration after local work releases.
      this.authState.set({ status: 'unavailable' });
      this.reconciliationPending = true;
      this.scheduleReconciliation();
    });

    this.destroyRef.onDestroy(() => {
      events.unsubscribe();
      this.destroyed = true;
      // Already subscribed operations may finish after their results lose ownership.
      this.generation++;

      this.clearSessionTimers();
    });
  }

  /** Sign in on subscription and emit the accepted account after resolving the bearer. */
  login(payload: LoginRequest): Observable<CurrentUserResponse> {
    return this.authenticate(
      () => this.authApi.login(payload),
      'login'
    );
  }

  /** Confirm signup on subscription and establish the resulting session. */
  verifyEmail(payload: VerifyEmailRequest): Observable<CurrentUserResponse> {
    return this.authenticate(
      () => this.authApi.verifyEmail(payload),
      'verification'
    );
  }

  /** Read the currently observable logout marker, including one written by another tab. */
  hasPendingLogout(): boolean {
    return this.pendingLogout.isPending();
  }

  /**
   * On subscription, record intent, block local access and notify peers
   * before attempting server cleanup. Concurrent calls join the active
   * cleanup. An HTTP failure leaves cleanup pending even if the cookie was
   * already deleted. Local sign-out is immediate once intent is recorded.
   */
  logout(): Observable<void> {
    return defer(() => {
      this.assertSessionGeneration(this.generation);

      if (this.logout$ !== null) {
        return this.logout$;
      }

      // Preserve the optional logout bearer before clearing local credentials.
      const token = this.accessToken?.value ?? null;

      this.pendingLogout.markPending();
      this.intentionalLogout = true;
      this.clearSession();
      this.reconciliationPending = false;
      this.coordinator.publish('session-ended');

      return this.startLogoutCleanup(token);
    });
  }

  /**
   * Join active cleanup or retry the pending marker. A retry may have only
   * the cookie to clear because local logout drops the original bearer.
   */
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

  /**
   * Wait for a local establishment to settle, then acquire the shared lock
   * before sending logout. This ordering lets cleanup follow an already
   * dispatched request that may set a cookie after local sign-out.
   */
  private startLogoutCleanup(token: string | null): Observable<void> {
    const ready$ = this.establishmentInProgress
      ? this.operationReleased.pipe(take(1))
      : of(undefined);

    const release = () => {
      this.logout$ = null;
      this.scheduleReconciliation();
    };

    // Cleanup continues even if the initiating view stops observing it.
    this.logout$ = ready$.pipe(
      switchMap(() => this.coordinator.runExclusive(
        () => this.cleanupPendingLogout(token)
      )),
      tap({ next: release, error: release }),
      shareReplay({ bufferSize: 1, refCount: false })
    );

    return this.logout$;
  }

  /**
   * Read the intent under the lock when available. Skip the request if
   * another operation already removed it. A successful response permits
   * removal of that specific marker. Failed removal or a visible replacement
   * leaves cleanup unresolved and blocks dependent establishment. The
   * lock serializes HTTP work while marker writes can still occur outside it.
   */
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

  /** Keep token consumption and candidate publication behind logout cleanup. */
  private assertNoPendingLogout(): void {
    if (this.hasPendingLogout() || this.logout$ !== null) {
      this.clearSession();
      throw new AuthError('AUTHENTICATION_REQUIRED');
    }
  }

  /**
   * Recheck session state on lifecycle events or explicit user retry.
   * Pending logout takes priority. Offline recovery still drops expired
   * local access and clears access for a pending logout. Online recovery
   * restores initializing or unavailable state, renews a due authenticated
   * session, or re-arms timers for a fresh token. Anonymous state stays idle.
   *
   * Manual recovery from unavailable uses the manual cooldown and surfaces
   * a restriction. Automatic calls skip work during a restriction or while
   * establishment is active.
   */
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

  /**
   * Resolve initial or unavailable state from the browser cookie. Joins
   * in-flight restoration. A settled attempt normally emits void even
   * after failure, so consumers read the resulting state for the outcome.
   */
  restoreSession(): Observable<void> {
    return this.restoreSessionInternal(false);
  }

  /** Apply subscription-time eligibility and resolve failures into local state. */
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
        // Recheck after waiting for the lock, before exchanging the current cookie.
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
          // A superseded restoration settles its callers without changing the new owner.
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
        // Keep the full refresh and current-user sequence running after callers unsubscribe.
        shareReplay({
          bufferSize: 1,
          refCount: false,
        })
      );

      return this.restoration$;
    });
  }

  /**
   * Acquire a bearer at subscription time. Join an active refresh, restore
   * unresolved state, or renew once the current token reaches its refresh
   * deadline. A failed renewal can still yield a live token for the same
   * generation. A token selected for an earlier owner is discarded.
   */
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

  /**
   * Withdraw the rejected bearer if it is still current. A delayed rejection
   * can use a newer valid bearer. Otherwise join ongoing renewal or acquire
   * a token through restoration. A replay requires a different value.
   */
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

  /**
   * Move to unavailable when the rejected bearer is still installed.
   * Keep the generation and account identity for subsequent recovery.
   */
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

  /**
   * Share renewal for an authenticated snapshot. Resolve the candidate
   * account under the same lock as refresh. A definitive failure clears
   * local access and sends a peer hint when the operation still owns the
   * generation. Other failures can leave the old live token installed.
   * Explicit refresh callers receive the error even when token acquisition
   * could still fall back to that bearer. If renewal installs a different
   * account, the captured generation in getAccessToken prevents delivery
   * to a protected request waiting for its previous owner's bearer.
   */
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
        // A queued refresh may have lost ownership before the browser grants the lock.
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
          // Cookie operations in other tabs can resume when the lock is released.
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

  /**
   * Start interactive establishment for a new generation. Reject overlap
   * with local session work or an authenticated snapshot. Clean up pending
   * logout within the lock before a request can set new credentials.
   * The visible state changes when the attempt settles. The local operation
   * flag controls admission while it is in flight.
   */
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
          // Peers reconcile only after the candidate identity was accepted locally.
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
        // Keep this attempt alive once started. A separate subscription to
        // the outer defer still goes through the interactive conflict checks.
        shareReplay({
          bufferSize: 1,
          refCount: false,
        })
      );
    });
  }

  /**
   * Reserve local establishment and suspend scheduled renewal. Return an
   * idempotent release used on result, error, and finalization.
   */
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

      // Clear the in-flight slot and re-arm timers before waking waiters.
      // A subscriber can synchronously initiate logout or another operation.
      this.scheduleSessionTimers();
      this.operationReleased.next();
      this.scheduleReconciliation();
    };
  }

  /**
   * Coalesce peer hints into a microtask once local work has settled.
   * Recheck eligibility when the microtask runs because a new operation
   * or logout can start between scheduling and execution.
   */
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

  /**
   * Validate a candidate bearer and resolve its owner through the explicit
   * `/auth/me` call before installing either. Generation and logout checks
   * guard both HTTP boundaries. A discarded result can already have
   * changed the browser cookie because cookie headers are handled by HTTP.
   */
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

        // Renewal can discover a different account in the shared cookie.
        // Advance the generation before publishing it so work for the old
        // owner, including the request that waited for this token, is stale.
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

  /**
   * Start the lifetime clock at request dispatch, after any lock wait, so
   * network and current-user lookup time consume the validity budget.
   */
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

  /** Recheck wall-clock expiry after asynchronous work or a delayed browser timer. */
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

  /** Fall back after failed renewal only while a live bearer still belongs to the captured owner. */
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

  /** Distinguish unresolved credentials from the settled anonymous view. */
  private createSessionError(): AuthError {
    const status = this.state().status;

    return new AuthError(
      status === 'initializing' ||
      status === 'unavailable'
        ? 'SESSION_UNAVAILABLE'
        : 'AUTHENTICATION_REQUIRED'
    );
  }

  /** Withdraw unusable local access while retaining the last known owner for recovery. */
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

  /** Rebuild both deadlines around the currently installed token, if it is still live. */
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

  /**
   * Enforce expiry independently of refresh, including while renewal is
   * blocked or in flight. Timer callbacks only own the captured token.
   */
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

      // A clamped timer can wake before the actual deadline.
      this.scheduleExpirationTimer(token);
    }, delay);
  }

  /**
   * Schedule the later of the refresh deadline, cooldown, and minimum
   * delay, provided it still precedes expiry. Recheck time, token ownership,
   * and active work when the timer fires. Unavailable sessions have no
   * timer to resume recovery when a cooldown elapses. The timer checks
   * session eligibility independently of the browser's online hint.
   */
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

  /** Enforce the origin block for all renewal, then apply the selected retry deadline. */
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

  /**
   * Block renewal after a structured refresh-stage origin rejection until
   * restrictions are reset. For other nondefinitive failures, extend the
   * automatic cooldown by at least 30 seconds. Manual recovery from
   * unavailable honors a valid numeric Retry-After, or the default delay
   * on 429 when the header is unusable.
   */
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

    // Bound the converted delay so the absolute retry deadlines stay representable.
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

  /**
   * Invalidate local ownership and publish the anonymous view. Browser
   * cookie deletion and upstream revocation are separate effects of HTTP.
   */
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

  /**
   * Clear the session on definitive rejection. Otherwise apply retry
   * restrictions and preserve a still-live bearer, or mark access unavailable.
   */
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

  /**
   * Resolve a failed login or verification after discarding local access.
   * Pending logout or a definitive rejection settles as anonymous. A
   * structured rate limit during submission preserves an existing anonymous
   * view. Other failures leave the outcome unavailable for later recovery.
   */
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

  /**
   * Pair failure evidence with the stage that produced it. Invalid login
   * credentials, invalid verification codes, and interactive HTTP 422
   * settle the submitted attempt. A refresh-stage missing or invalid cookie
   * and recognized account restrictions settle local access.
   *
   * An inactive account passed to current-user validation is also definitive.
   * A current-user 401, malformed success, transport failure, or ambiguous
   * server error leaves the session outcome unresolved.
   */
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
