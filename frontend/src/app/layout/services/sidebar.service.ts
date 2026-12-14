import {
  DestroyRef,
  DOCUMENT,
  inject,
  Injectable,
  signal
} from '@angular/core';

/**
 * Owns the sidebar width state for both the toggle and shell grid. The shell's
 * CSS makes the sidebar visible from 768 px. This service starts it collapsed
 * below 1024 px and expands it at 1024 px and above. The media query listener
 * is removed when the service is destroyed.
 */
@Injectable({ providedIn: 'root' })
export class SidebarService {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  private readonly desktopQuery =
    this.document.defaultView?.matchMedia('(min-width: 1024px)');

  // Use the collapsed layout when a browser media query is unavailable.
  private readonly collapsedState = signal(
    !(this.desktopQuery?.matches ?? false)
  );

  /** Read-only width state shared by the sidebar presentation and the shell. */
  readonly isCollapsed = this.collapsedState.asReadonly();

  constructor() {
    // Crossing the media threshold resets any manual override.
    const listener = (event: MediaQueryListEvent): void => {
      this.collapsedState.set(!event.matches);
    };

    this.desktopQuery?.addEventListener('change', listener);

    this.destroyRef.onDestroy(() => {
      this.desktopQuery?.removeEventListener('change', listener);
    });
  }

  /** Flips the in-memory state until the next toggle or threshold crossing. */
  toggle(): void {
    this.collapsedState.update(collapsed => !collapsed);
  }
}
