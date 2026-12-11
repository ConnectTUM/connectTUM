import {
  DOCUMENT,
  DestroyRef,
  effect,
  inject,
  Injectable,
} from '@angular/core';
import { NetworkService } from '../network/network.service';
import { AuthService } from './auth.service';

@Injectable({
  providedIn: 'root',
})
export class AuthLifecycleService {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly network = inject(NetworkService);
  private readonly auth = inject(AuthService);

  constructor() {
    const window = this.document.defaultView;
    let wasOnline = this.network.isOnline();
    let destroyed = false;

    const recover = () => {
      if (destroyed) {
        return;
      }

      this.auth.recoverSession(this.network.isOnline()).subscribe({
        error: () => {
          // AuthService handles session state and retry restrictions.
        },
      });
    };

    const handleVisibility = () => {
      if (this.document.visibilityState === 'visible') {
        recover();
      }
    };

    this.document.addEventListener('visibilitychange', handleVisibility);
    window?.addEventListener('pageshow', recover);

    effect(() => {
      const online = this.network.isOnline();
      const reconnected = online && !wasOnline;
      wasOnline = online;

      if (reconnected) {
        // Avoid tracking authentication signals in the connectivity effect.
        queueMicrotask(recover);
      }
    });

    this.destroyRef.onDestroy(() => {
      destroyed = true;
      this.document.removeEventListener('visibilitychange', handleVisibility);
      window?.removeEventListener('pageshow', recover);
    });
  }
}

