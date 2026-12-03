import {
  DOCUMENT,
  DestroyRef,
  inject,
  Injectable,
  signal,
  computed
} from '@angular/core';

@Injectable({
  providedIn: 'root'
})
export class NetworkService {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly window = this.document.defaultView;

  private readonly onlineState = signal(
    this.window?.navigator.onLine ?? true
  );

  readonly isOnline = this.onlineState.asReadonly();
  readonly isOffline = computed(() => !this.isOnline());

  constructor() {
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
