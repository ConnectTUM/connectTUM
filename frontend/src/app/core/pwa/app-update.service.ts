import {
  DOCUMENT,
  inject,
  Injectable,
  signal
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate } from '@angular/service-worker';

/**
 * Exposes Angular service worker version readiness and unrecoverable client
 * state to the root update banner. Registration is configured in app.config.ts
 * for supported browsers outside development mode. Cached app assets can
 * support offline rendering. Authenticated API requests still need connectivity
 * to the backend because the worker has no API data cache group or mutation queue.
 */
@Injectable({
  providedIn: 'root'
})
export class AppUpdateService {
  private readonly document = inject(DOCUMENT);
  private readonly swUpdate = inject(SwUpdate);

  private readonly updateAvailableState = signal(false);
  private readonly unrecoverableState = signal(false);

  /** Stays true for this app instance once the worker emits `VERSION_READY`. */
  readonly updateAvailable = this.updateAvailableState.asReadonly();

  /** Stays true for this app instance once the worker requests recovery by reload. */
  readonly unrecoverable = this.unrecoverableState.asReadonly();

  constructor() {
    // isEnabled gates event observation. Registration and readiness happen independently.
    if (!this.swUpdate.isEnabled) {
      return;
    }

    // Observe worker events for this injection context's lifetime. Detection
    // and installation failure give no indication that a version is ready.
    this.swUpdate.versionUpdates
      .pipe(takeUntilDestroyed())
      .subscribe(event => {

        if (event.type === 'VERSION_READY') {
          this.updateAvailableState.set(true);
        }
      });

    this.swUpdate.unrecoverable
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        this.unrecoverableState.set(true);
      });
  }

  /**
   * Reloads the current page so the worker can serve the available version on
   * navigation. There is no in-place activation step, and the banner owns the
   * browser connectivity check before invoking this action.
   */
  reloadApplication(): void {
    this.document.defaultView?.location.reload();
  }
}
