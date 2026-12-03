import {
  DOCUMENT,
  inject,
  Injectable,
  signal
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { SwUpdate } from '@angular/service-worker';

@Injectable({
  providedIn: 'root'
})
export class AppUpdateService {
  private readonly document = inject(DOCUMENT);
  private readonly swUpdate = inject(SwUpdate);

  private readonly updateAvailableState = signal(false);
  private readonly unrecoverableState = signal(false);

  readonly updateAvailable = this.updateAvailableState.asReadonly();
  readonly unrecoverable = this.unrecoverableState.asReadonly();

  constructor() {
    if (!this.swUpdate.isEnabled) {
      return;
    }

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

  reloadApplication(): void {
    this.document.defaultView?.location.reload();
  }
}
