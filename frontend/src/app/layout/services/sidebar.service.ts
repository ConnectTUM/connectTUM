import {
  DestroyRef,
  DOCUMENT,
  inject,
  Injectable,
  signal
} from '@angular/core';

@Injectable({ providedIn: 'root' })
export class SidebarService {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  private readonly desktopQuery =
    this.document.defaultView?.matchMedia('(min-width: 1024px)');

  private readonly collapsedState = signal(
    !(this.desktopQuery?.matches ?? false)
  );

  readonly isCollapsed = this.collapsedState.asReadonly();

  constructor() {
    const listener = (event: MediaQueryListEvent): void => {
      this.collapsedState.set(!event.matches);
    };

    this.desktopQuery?.addEventListener('change', listener);

    this.destroyRef.onDestroy(() => {
      this.desktopQuery?.removeEventListener('change', listener);
    });
  }

  toggle(): void {
    this.collapsedState.update(collapsed => !collapsed);
  }
}
