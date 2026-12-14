import { DOCUMENT } from '@angular/common';
import { Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationCancel, NavigationCancellationCode, NavigationStart, NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { finalize } from 'rxjs';
import { isProfilePending } from './features/onboarding/guards/onboarding.guard';
import { ProfileService } from './features/profile/data-access/profile.service';
import { AuthError } from './core/auth/auth-error';
import { AuthService } from './core/auth/auth.service';
import { resolveReturnUrl } from './core/auth/return-url';
import { NetworkService } from './core/network/network.service';
import { OfflineBanner } from './shared/components/offline-banner/offline-banner';
import { AppUpdateBanner } from './shared/components/app-update-banner/app-update-banner';
import { SessionStatus } from './shared/components/session-status/session-status';

/**
 * Root viewport for routed layouts and pages. Offline and update banners live
 * outside the viewport so they can remain visible during navigation and session
 * initialization. Session status also renders independently of the outlet.
 *
 * The root reads auth and profile signals while restoration is in progress.
 * Guards decide whether a route can activate. After activation,
 * the root continues to observe access state and can hide the existing outlet
 * when that state changes. The template's hidden binding leaves mounted
 * components intact until navigation changes the route tree.
 */
@Component({
  selector: 'app-root',
  imports: [RouterOutlet, OfflineBanner, AppUpdateBanner, SessionStatus],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly auth = inject(AuthService);
  private readonly profiles = inject(ProfileService);
  private readonly activeOnboarding = signal(false);
  private readonly profileRequired = signal(false);
  private readonly router = inject(Router);
  protected readonly network = inject(NetworkService);

  // Access and owner refer to the committed route tree and can outlast a session change.
  private readonly activeAccess = signal<'authenticated' | 'admin' | null>(null);
  private readonly activeDestination = signal('/');
  private readonly activeGuest = signal(false);
  private readonly protectedOwnerId = signal<string | null>(null);
  private readonly replacingProtectedTree = signal(false);

  /** Derives viewport visibility from the active tree, current session and profile. */
  protected readonly accessBlocked = computed(() => {
    if (this.replacingProtectedTree()) return true;
    const access = this.activeAccess();
    const state = this.auth.state();
    return access !== null && (
      state.status !== 'authenticated' ||
      state.user.id !== this.protectedOwnerId() ||
      (access === 'admin' && state.user.role !== 'admin') ||
      (this.profileRequired() && state.user.role === 'student' && !this.profiles.isComplete())
    );
  });

  private readonly pendingDestination = signal<string | null>(null);
  protected readonly retrying = signal(false);
  protected readonly retryFeedback = signal<'cooldown' | 'blocked' | null>(null);

  /**
   * Builds the status shown alongside the root outlet. Session initialization
   * always shows the loading view. A pending incomplete student profile uses
   * the same view during navigation or on a route requiring profile completion.
   * Session unavailability is shown for an active protected view or a pending
   * destination from rejected navigation.
   */
  protected readonly sessionStatus = computed(() => {
    const status = this.auth.state().status;

    if (status === 'initializing') return status;
    const state = this.auth.state();
    if (state.status === 'authenticated' && state.user.role === 'student' &&
      !this.profiles.isComplete() && isProfilePending(this.profiles.state()) &&
      (this.router.currentNavigation() || this.profileRequired())) return 'initializing';
    if (status === 'unavailable' && (this.pendingDestination() !== null || this.activeAccess() !== null)) return status;
    return null;
  });

  constructor() {
    // Capture active route metadata after successful navigation. Angular tears
    // down the router event subscription with this component's injection context.
    this.router.events.pipe(takeUntilDestroyed()).subscribe(event => {
      if (event instanceof NavigationEnd) {
        let route = this.router.routerState.snapshot.root;
        let access: 'authenticated' | 'admin' | null = null;
        // Resolve the strongest access requirement along the active branch.
        while (true) {
          const required = route.data['access'];
          if (required === 'admin' || (required === 'authenticated' && access !== 'admin')) {
            access = required;
          }
          if (!route.firstChild) break;
          route = route.firstChild;
        }
        const state = this.auth.state();
        if (access === null) {
          this.protectedOwnerId.set(null);
        } else if (this.activeAccess() === null && state.status === 'authenticated') {
          this.protectedOwnerId.set(state.user.id);
        }
        // View-specific flags come from the deepest active route snapshot.
        this.activeOnboarding.set(route.data['onboarding'] === true);
        this.profileRequired.set(route.data['profileRequired'] === true);
        this.activeGuest.set(route.data['guestOnly'] === true);
        this.activeAccess.set(access);
        this.activeDestination.set(event.urlAfterRedirects);
      } else if (event instanceof NavigationStart) {
        this.pendingDestination.set(null);
      } else if (
        event instanceof NavigationCancel &&
        event.code === NavigationCancellationCode.GuardRejected &&
        this.auth.state().status === 'unavailable'
      ) {
        this.pendingDestination.set(this.safeDestination(event.url));
      }
    });

    effect(() => {
      if (this.auth.state().status !== 'unavailable') {
        this.retryFeedback.set(null);
      }
    });

    effect(() => {
      const destination = this.pendingDestination();
      const status = this.auth.state().status;

      if (!destination || this.router.currentNavigation() || this.replacingProtectedTree()) return;
      const state = this.auth.state();
      if (this.activeAccess() !== null && state.status === 'authenticated' &&
        state.user.id !== this.protectedOwnerId()) return;
      if (status !== 'authenticated' && status !== 'unauthenticated') return;
      if (status === 'unauthenticated' && this.auth.wasIntentionalLogout && this.activeAccess() !== null) return;

      untracked(() => {
        this.pendingDestination.set(null);
        void this.router.navigateByUrl(destination, { replaceUrl: true });
      });
    });
    effect(() => {
      if (!this.activeGuest() || this.auth.state().status !== 'authenticated' ||
        this.router.currentNavigation() || this.replacingProtectedTree() ||
        this.pendingDestination()) return;

      const destination = this.activeDestination();
      untracked(() => {
        const returnUrl = this.router.parseUrl(destination).queryParamMap.get('returnUrl');
        void this.router.navigateByUrl(resolveReturnUrl(returnUrl), { replaceUrl: true });
      });
    });

    effect(() => {
      const access = this.activeAccess();
      const state = this.auth.state();
      const destination = this.activeDestination();
      if (!access || this.router.currentNavigation() || this.replacingProtectedTree()) return;

      if (state.status === 'authenticated' && state.user.id !== this.protectedOwnerId()) {
        const target = this.pendingDestination() ?? destination;
        untracked(() => { void this.replaceProtectedTree(target); });
        return;
      }

      if (state.status === 'unauthenticated' && this.auth.wasIntentionalLogout) {
        untracked(() => {
          this.pendingDestination.set(null);
          void this.router.navigateByUrl('/login', { replaceUrl: true });
        });
        return;
      }

      if (this.pendingDestination()) return;

      if (state.status === 'unauthenticated') {
        untracked(() => {
          void this.router.navigate(['/login'], {
            queryParams: { returnUrl: this.safeDestination(destination) },
            replaceUrl: true
          });
        });
      } else if (state.status === 'authenticated' && this.activeOnboarding() &&
        (state.user.role === 'admin' || this.profiles.isComplete())) {
        untracked(() => { void this.router.navigateByUrl(this.safeDestination(destination), { replaceUrl: true }); });
      } else if (state.status === 'authenticated' && this.profileRequired() &&
        state.user.role === 'student' && !this.profiles.isComplete() &&
        !isProfilePending(this.profiles.state())) {
        untracked(() => { void this.router.navigate(['/onboarding'], {
          queryParams: { returnUrl: this.safeDestination(destination) }, replaceUrl: true
        }); });
      } else if (access === 'admin' && state.status === 'authenticated' && state.user.role !== 'admin') {
        untracked(() => {
          void this.router.navigateByUrl('/discover/study', { replaceUrl: true });
        });
      }
    });
  }

  private safeDestination(destination: string): string {
    const tree = this.router.parseUrl(destination);
    if (destination.split(/[?#]/)[0] === '/onboarding') {
      return resolveReturnUrl(tree.queryParamMap.get('returnUrl'));
    }
    return resolveReturnUrl(destination);
  }

  private async replaceProtectedTree(destination: string): Promise<void> {
    this.replacingProtectedTree.set(true);
    const target = this.safeDestination(destination);
    try {
      // Leave the protected route tree entirely before entering it again.
      const left = await this.router.navigateByUrl('/__session-transition', {
        skipLocationChange: true
      });
      if (left && this.activeAccess() === null &&
        this.activeDestination() === '/__session-transition' && !this.router.currentNavigation()) {
        const state = this.auth.state();
        if (state.status === 'unauthenticated') {
          await this.router.navigate(['/login'], {
            queryParams: this.auth.wasIntentionalLogout ? {} : { returnUrl: target },
            replaceUrl: true
          });
        } else {
          // Run the normal guards again, including administrator authorization.
          await this.router.navigateByUrl(target, { replaceUrl: true });
        }
      }
    } catch (error: unknown) {
      console.error('Protected route replacement failed', error);
    } finally {
      if (this.hasSafeReplacementDestination()) {
        this.replacingProtectedTree.set(false);
      } else {
        // Keep the old viewport hidden until the browser destroys this app.
        // Do not release the lock and repeatedly attempt a failed transition.
        this.reloadProtectedDestination(target);
      }
    }
  }

  private hasSafeReplacementDestination(): boolean {
    if (this.activeDestination() === '/__session-transition') return false;
    const access = this.activeAccess();
    if (access === null) return true;
    const state = this.auth.state();
    return state.status === 'authenticated' &&
      state.user.id === this.protectedOwnerId() &&
      (access !== 'admin' || state.user.role === 'admin');
  }

  private reloadProtectedDestination(destination: string): void {
    const target = this.safeDestination(destination);
    try {
      this.document.defaultView?.location.replace(target);
    } catch (error: unknown) {
      // Fail closed if browser navigation itself cannot be initiated.
      console.error('Protected route reload failed', error);
    }
  }

  protected retrySession(): void {
    if (this.retrying() || this.network.isOffline()) return;

    this.retryFeedback.set(null);
    this.retrying.set(true);
    this.auth.recoverSession(true, 'manual').pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.retrying.set(false))
    ).subscribe({
      error: (error: unknown) => {
        if (error instanceof AuthError) {
          if (error.code === 'REFRESH_COOLDOWN_ACTIVE') this.retryFeedback.set('cooldown');
          else if (error.code === 'REFRESH_BLOCKED') this.retryFeedback.set('blocked');
        }
      }
    });
  }

  protected goToLogin(): void {
    const returnUrl = this.safeDestination(this.pendingDestination() ?? this.activeDestination());
    this.pendingDestination.set(null);
    void this.router.navigate(['/login'], {
      queryParams: { returnUrl },
      replaceUrl: true
    });
  }
}
