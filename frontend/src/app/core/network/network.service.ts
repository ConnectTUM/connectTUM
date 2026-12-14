import {
  DOCUMENT,
  DestroyRef,
  inject,
  Injectable,
  signal,
  computed
} from '@angular/core';

/**
 * Shares the browser's connectivity hint with banners and recovery flows.
 * An online value allows callers to attempt work. API reachability and
 * session validity are established by their own request flows. Authentication
 * and profile services use transitions back online to consider recovery.
 */
@Injectable({
  providedIn: 'root'
})
export class NetworkService {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly window = this.document.defaultView;

  // Start with the browser's current hint, defaulting to online without a window.
  private readonly onlineState = signal(
    this.window?.navigator.onLine ?? true
  );

  /** Read-only browser hint used by reconnection and retry consumers. */
  readonly isOnline = this.onlineState.asReadonly();

  /** Inverse of the same hint for offline indicators and disabled actions. */
  readonly isOffline = computed(() => !this.isOnline());

  constructor() {
    // Browser events maintain the state until this service is destroyed.
    const handleOnline = () => this.onlineState.set(true);
    const handleOffline = () => this.onlineState.set(false);

    this.window?.addEventListener('online', handleOnline);
    this.window?.addEventListener('offline', handleOffline);

    this.destroyRef.onDestroy(() => {
      this.window?.removeEventListener('online', handleOnline);
      this.window?.removeEventListener('offline', handleOffline);
    });
  }
}
