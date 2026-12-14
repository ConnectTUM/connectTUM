import { HttpErrorResponse } from '@angular/common/http';
import {
  catchError, defer, finalize, map, Observable, of, shareReplay, tap, throwError,
} from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  computed, DestroyRef, effect, inject, Injectable, signal, untracked,
} from '@angular/core';

import { ProfileApiService } from './profile-api.service';
import { ProfileError } from './profile-error';
import { ProfileResponse, ProfileUpdate } from './profile.models';
import { isProfileResponse } from './profile-response.validation';
import { getRetryAfterSeconds } from '../../../core/api/api-error';
import { NetworkService } from '../../../core/network/network.service';
import { AuthService } from '../../../core/auth/auth.service';
import {
  isSameProfileOwner,
  OwnedProfileState,
  ProfileOwner,
  ProfileState,
} from './profile-state';

/**
 * Owns the in-memory profile snapshot shared by the root, route guards,
 * onboarding and the profile editor. Bootstrap enables tracking before
 * session restoration. The first authenticated owner triggers retrieval and
 * a validated response supplies the backend's completeness decision.
 *
 * State belongs to an authenticated user ID and session generation. Same-user
 * renewal can reuse the snapshot. Temporary session unavailability hides it
 * until that owner returns. A replacement session must establish its own
 * snapshot, even when it belongs to the same account.
 */
@Injectable({ providedIn: 'root' })
export class ProfileService {
  private readonly auth = inject(AuthService);
  private readonly api = inject(ProfileApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly network = inject(NetworkService);
  /** Earliest wall-clock time at which this owner can start another HTTP request. */
  private cooldown: { owner: ProfileOwner; until: number } | null = null;
  private destroyed = false;
  /** Remembers a reconnect for an unavailable profile while auth is recovering. */
  private pendingRecovery: ProfileOwner | null = null;
  private readonly started = signal(false);
  /** Current shared GET, keyed by owner so a replacement session can load immediately. */
  private loading: { owner: ProfileOwner; response$: Observable<ProfileResponse> } | null = null;
  private readonly stored = signal<OwnedProfileState | null>(null);

  /** The current authenticated identity and the generation that owns its requests. */
  private readonly owner = computed<ProfileOwner | null>(() => {
    const state = this.auth.state();
    return state.status === 'authenticated'
      ? { userId: state.user.id, generation: this.auth.sessionGeneration }
      : null;
  });

  /** Gate reads immediately, even before the lifecycle effect clears obsolete storage. */
  private readonly accessible = computed(() => {
    const stored = this.stored();
    return stored !== null && isSameProfileOwner(stored.owner, this.owner())
      ? stored
      : null;
  });

  /** Inaccessible or uninitialized state is exposed as idle. */
  readonly state = computed<ProfileState>(() =>
    this.accessible()?.state ?? { status: 'idle' }
  );

  /** The last confirmed profile while ready, including during a pending PATCH. */
  readonly profile = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.profile : null;
  });

  /** Loading and updating have separate lifetimes. A PATCH retains a ready snapshot. */
  readonly isLoading = computed(() => this.state().status === 'loading');
  /** True while an update occupies the current owner's write slot. */
  readonly isUpdating = computed(() => this.accessible()?.updating ?? false);
  /** Uses the accepted server flag without deriving completeness from editable fields. */
  readonly isComplete = computed(() => this.profile()?.is_complete === true);
  /**
   * Identifies a student with a confirmed incomplete profile. Guards also
   * send missing or unavailable profiles to onboarding for recovery.
   */
  readonly requiresOnboarding = computed(() =>
    this.auth.currentUser()?.role === 'student' &&
    this.profile()?.is_complete === false
  );
  constructor() {
    let wasOnline = this.network.isOnline();
    effect(() => {
      const online = this.network.isOnline();
      const reconnected = online && !wasOnline;
      wasOnline = online;
      if (!this.started()) return;

      const owner = this.owner();
      const status = this.auth.state().status;
      const generation = this.auth.sessionGeneration;

      // Storage changes made by a load must not retrigger this lifecycle effect.
      untracked(() => {
        if (this.cooldown && (
          this.cooldown.owner.generation !== generation ||
          status === 'unauthenticated'
        )) this.cooldown = null;

        const stored = this.stored();
        if (stored && (
          stored.owner.generation !== generation ||
          status === 'unauthenticated' ||
          (owner !== null && !isSameProfileOwner(stored.owner, owner))
        )) this.stored.set(null);

        if (this.pendingRecovery && (
          this.pendingRecovery.generation !== generation ||
          status === 'unauthenticated' ||
          (owner !== null && !isSameProfileOwner(this.pendingRecovery, owner))
        )) this.pendingRecovery = null;

        // Use retained state so a reconnect can be recorded before auth resolves.
        const current = this.stored();
        if (reconnected && current?.state.status === 'unavailable') {
          this.pendingRecovery = current.owner;
        }

        if (owner === null) return;
        if (this.state().status === 'idle') {
          this.pendingRecovery = null;
          this.loadProfile().subscribe({
            error: () => { /* State owns load failures. */ },
          });
        } else if (online && isSameProfileOwner(this.pendingRecovery, owner)) {
          // Consume the reconnect once. A blocked or failed retry can be retried manually.
          this.pendingRecovery = null;
          if (this.state().status === 'unavailable') {
            this.retryProfile().subscribe({
              error: () => { /* Manual recovery remains available. */ },
            });
          }
        }
      });
    });
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.stored.set(null);
      this.loading = null;
      this.cooldown = null;
      this.pendingRecovery = null;
    });
  }

  /** Enables automatic loading and reconnect recovery through the lifecycle effect. */
  start(): void {
    this.started.set(true);
  }

  /**
   * Reuses the normal load path for recovery. A ready snapshot or shared GET
   * is reused when present. A missing or unavailable snapshot needs a fresh
   * GET, subject to owner, connectivity and cooldown checks. Cooldown expiry
   * allows a later attempt. It does not schedule one.
   */
  retryProfile(): Observable<ProfileResponse> {
    return this.loadProfile();
  }

  /** Rejects a new network attempt during local offline state or this owner's cooldown. */
  private assertRequestAllowed(owner: ProfileOwner): void {
    if (!this.network.isOnline()) throw new ProfileError('PROFILE_OFFLINE');
    if (this.cooldown && isSameProfileOwner(this.cooldown.owner, owner) &&
        Date.now() < this.cooldown.until) {
      throw new ProfileError('PROFILE_RETRY_COOLDOWN_ACTIVE');
    }
  }

  /**
   * Records a valid numeric Retry-After from an HTTP failure, or 30 seconds
   * for a 429 without one. A new failure can only extend an existing cutoff
   * for the same owner. The cutoff is checked on later attempts.
   */
  private recordCooldown(owner: ProfileOwner, error: unknown): void {
    if (!(error instanceof HttpErrorResponse)) return;
    const seconds = getRetryAfterSeconds(error);
    if (seconds === null && error.status !== 429) return;
    const until = Math.min(Number.MAX_SAFE_INTEGER, Date.now() + (seconds ?? 30) * 1000);
    const previous = this.cooldown;
    this.cooldown = { owner, until: Math.max(until,
      previous && isSameProfileOwner(previous.owner, owner) ? previous.until : 0) };
  }

  /**
   * Captures ownership at subscription. Returns the current ready snapshot,
   * joins the owner's in-flight GET, or starts a load and publishes loading.
   * HTTP 404 becomes missing. Other failures, including rejected response
   * bodies, become unavailable when the request still owns the state.
   * Request errors also propagate through the observable.
   */
  loadProfile(): Observable<ProfileResponse> {
    return defer(() => {
      const owner = this.owner();
      if (this.destroyed || owner === null) {
        return throwError(() => new ProfileError('PROFILE_NOT_READY'));
      }
      this.assertOwner(owner);
      // Cached and in-flight reads remain usable during a request cooldown.
      const cached = this.profile();
      if (cached !== null) return of(cached);
      if (this.loading && isSameProfileOwner(this.loading.owner, owner)) {
        return this.loading.response$;
      }

      if (!this.network.isOnline() && this.state().status !== 'missing') {
        this.stored.set({ owner, state: { status: 'unavailable' }, updating: false });
      }
      this.assertRequestAllowed(owner);
      this.stored.set({ owner, state: { status: 'loading' }, updating: false });
      // A stale request may settle after a new session installs its own GET.
      const release = () => {
        if (this.loading?.response$ === response$) this.loading = null;
      };
      const response$: Observable<ProfileResponse> = defer(() => this.api.getMyProfile()).pipe(
        map((response) => {
          return this.acceptResponse(owner, response);
        }),
        catchError((error: unknown) => {
          if (this.canRecordFailure(owner)) {
            this.recordCooldown(owner, error);
            this.stored.set({
              owner,
              state: { status: error instanceof HttpErrorResponse && error.status === 404
                ? 'missing' : 'unavailable' },
              updating: false,
            });
          } else if (isSameProfileOwner(this.stored()?.owner ?? null, owner)) {
            this.stored.set(null);
          }
          return throwError(() => error);
        }),
        // Release before notifying subscribers, which can immediately retry on error.
        tap({ next: release, error: release, complete: release }),
        finalize(release),
        takeUntilDestroyed(this.destroyRef),
        // The shared GET survives a view's unsubscribe and ends on service destruction.
        shareReplay({ bufferSize: 1, refCount: false })
      );
      this.loading = { owner, response$ };
      return response$;
    });
  }

  /**
   * Patches a ready profile for the authenticated owner. Subscription acquires
   * the local write slot and rejects a concurrent update for the same owner.
   * Reads keep using the last confirmed snapshot until an accepted response
   * replaces it. The payload is sent as supplied and the server applies the
   * partial update.
   *
   * HTTP 400, 409, 422 and 429 retain the previous snapshot. HTTP 404
   * marks it missing. Other failures can leave persistence uncertain, so
   * the state becomes unavailable and a later GET can reconcile it. Profile
   * recovery only issues GET. Separately, the shared auth interceptor may
   * replay a PATCH once after a recognized invalid-token 401.
   *
   * The write slot is local to this service. The backend locks the row while
   * applying the patch, and competing clients can overwrite supplied fields.
   */
  updateProfile(payload: ProfileUpdate): Observable<ProfileResponse> {
    return defer(() => {
      const owner = this.owner();
      if (this.destroyed || owner === null) {
        return throwError(() => new ProfileError('PROFILE_NOT_READY'));
      }
      this.assertOwner(owner);
      if (this.isUpdating()) {
        return throwError(() => new ProfileError('PROFILE_UPDATE_IN_PROGRESS'));
      }
      const previous = this.profile();
      if (previous === null) {
        return throwError(() => new ProfileError('PROFILE_NOT_READY'));
      }

      this.assertRequestAllowed(owner);
      // Reserve the slot before dispatch so another subscription sees it.
      this.stored.set({ owner, state: { status: 'ready', profile: previous }, updating: true });

      return defer(() => this.api.updateMyProfile(payload)).pipe(
        map((response) => {
          return this.acceptResponse(owner, response);
        }),
        catchError((error: unknown) => {
          if (this.canRecordFailure(owner)) {
            this.recordCooldown(owner, error);
            // A transport failure or unusable response can follow a committed PATCH.
            let state: ProfileState = { status: 'unavailable' };
            if (error instanceof HttpErrorResponse) {
              if (error.status === 404) {
                state = { status: 'missing' };
              } else if ([400, 409, 422, 429].includes(error.status)) {
                state = { status: 'ready', profile: previous };
              }
            }
            this.stored.set({ owner, state, updating: false });
          } else if (isSameProfileOwner(this.stored()?.owner ?? null, owner)) {
            this.stored.set(null);
          }
          return throwError(() => error);
        }),
        takeUntilDestroyed(this.destroyRef),
        // Keep processing the response even if the submitting view leaves.
        shareReplay({ bufferSize: 1, refCount: false })
      );
    });
  }

  /** Accepts a result only when the session, wire shape and profile ID all match. */
  private acceptResponse(owner: ProfileOwner, response: unknown): ProfileResponse {
    this.assertOwner(owner);
    if (!isProfileResponse(response)) {
      throw new ProfileError('INVALID_PROFILE_RESPONSE');
    }
    if (response.id !== owner.userId) {
      throw new ProfileError('PROFILE_OWNER_MISMATCH');
    }
    this.stored.set({
      owner,
      state: { status: 'ready', profile: response },
      updating: false,
    });
    return response;
  }

  /**
   * A same-generation failure may settle stored state during temporary auth
   * unavailability. The state remains hidden until the owner returns. A
   * superseded operation can only clear stored state tagged with its own owner.
   */
  private canRecordFailure(owner: ProfileOwner): boolean {
    return !this.destroyed &&
      this.auth.sessionGeneration === owner.generation &&
      (isSameProfileOwner(owner, this.owner()) ||
        this.auth.state().status === 'unavailable');
  }

  /** Rechecks identity and generation before requests and responses, including pending logout. */
  private assertOwner(owner: ProfileOwner): void {
    if (this.destroyed || this.auth.sessionGeneration !== owner.generation ||
        !isSameProfileOwner(owner, this.owner())) {
      throw new ProfileError('PROFILE_SESSION_SUPERSEDED');
    }
    this.auth.assertProtectedSession(owner.generation);
  }
}
