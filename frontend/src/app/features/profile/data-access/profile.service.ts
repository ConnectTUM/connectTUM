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

@Injectable({ providedIn: 'root' })
export class ProfileService {
  private readonly auth = inject(AuthService);
  private readonly api = inject(ProfileApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly network = inject(NetworkService);
  private cooldown: { owner: ProfileOwner; until: number } | null = null;
  private destroyed = false;
  private pendingRecovery: ProfileOwner | null = null;
  private readonly started = signal(false);
  private loading: { owner: ProfileOwner; response$: Observable<ProfileResponse> } | null = null;
  private readonly stored = signal<OwnedProfileState | null>(null);

  private readonly owner = computed<ProfileOwner | null>(() => {
    const state = this.auth.state();
    return state.status === 'authenticated'
      ? { userId: state.user.id, generation: this.auth.sessionGeneration }
      : null;
  });

  private readonly accessible = computed(() => {
    const stored = this.stored();
    return stored !== null && isSameProfileOwner(stored.owner, this.owner())
      ? stored
      : null;
  });

  readonly state = computed<ProfileState>(() =>
    this.accessible()?.state ?? { status: 'idle' }
  );

  readonly profile = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.profile : null;
  });

  readonly isLoading = computed(() => this.state().status === 'loading');
  readonly isUpdating = computed(() => this.accessible()?.updating ?? false);
  readonly isComplete = computed(() => this.profile()?.is_complete === true);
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

  start(): void {
    this.started.set(true);
  }

  retryProfile(): Observable<ProfileResponse> {
    return this.loadProfile();
  }

  private assertRequestAllowed(owner: ProfileOwner): void {
    if (!this.network.isOnline()) throw new ProfileError('PROFILE_OFFLINE');
    if (this.cooldown && isSameProfileOwner(this.cooldown.owner, owner) &&
        Date.now() < this.cooldown.until) {
      throw new ProfileError('PROFILE_RETRY_COOLDOWN_ACTIVE');
    }
  }

  private recordCooldown(owner: ProfileOwner, error: unknown): void {
    if (!(error instanceof HttpErrorResponse)) return;
    const seconds = getRetryAfterSeconds(error);
    if (seconds === null && error.status !== 429) return;
    const until = Math.min(Number.MAX_SAFE_INTEGER, Date.now() + (seconds ?? 30) * 1000);
    const previous = this.cooldown;
    this.cooldown = { owner, until: Math.max(until,
      previous && isSameProfileOwner(previous.owner, owner) ? previous.until : 0) };
  }

  loadProfile(): Observable<ProfileResponse> {
    return defer(() => {
      const owner = this.owner();
      if (this.destroyed || owner === null) {
        return throwError(() => new ProfileError('PROFILE_NOT_READY'));
      }
      this.assertOwner(owner);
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
        tap({ next: release, error: release, complete: release }),
        finalize(release),
        takeUntilDestroyed(this.destroyRef),
        shareReplay({ bufferSize: 1, refCount: false })
      );
      this.loading = { owner, response$ };
      return response$;
    });
  }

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
      this.stored.set({ owner, state: { status: 'ready', profile: previous }, updating: true });

      return defer(() => this.api.updateMyProfile(payload)).pipe(
        map((response) => {
          return this.acceptResponse(owner, response);
        }),
        catchError((error: unknown) => {
          if (this.canRecordFailure(owner)) {
            this.recordCooldown(owner, error);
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
        shareReplay({ bufferSize: 1, refCount: false })
      );
    });
  }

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

  private canRecordFailure(owner: ProfileOwner): boolean {
    return !this.destroyed &&
      this.auth.sessionGeneration === owner.generation &&
      (isSameProfileOwner(owner, this.owner()) ||
        this.auth.state().status === 'unavailable');
  }

  private assertOwner(owner: ProfileOwner): void {
    if (this.destroyed || this.auth.sessionGeneration !== owner.generation ||
        !isSameProfileOwner(owner, this.owner())) {
      throw new ProfileError('PROFILE_SESSION_SUPERSEDED');
    }
    this.auth.assertProtectedSession(owner.generation);
  }
}
