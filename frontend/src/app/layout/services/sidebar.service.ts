import {
  computed,
  DestroyRef,
  DOCUMENT,
  inject,
  Injectable,
  signal
} from '@angular/core';

export type SidebarPreference = 'auto' | 'expanded' | 'collapsed';

@Injectable({ providedIn: 'root' })
export class SidebarService {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  private readonly storageKey = 'connecttum.sidebar';

  private readonly desktopQuery =
    this.document.defaultView?.matchMedia('(min-width: 1024px)');

  private readonly preferenceState = signal<SidebarPreference>(
    this.loadPreference()
  );

  private readonly desktopState = signal(
    this.desktopQuery?.matches ?? false
  );

  readonly preference = this.preferenceState.asReadonly();

  readonly isCollapsed = computed(() => {
    switch (this.preference()) {
      case 'expanded':
        return false;

      case 'collapsed':
        return true;

      case 'auto':
        return !this.desktopState();
    }
  });

  constructor() {
    const listener = (event: MediaQueryListEvent): void => {
      this.desktopState.set(event.matches);
    };

    this.desktopQuery?.addEventListener('change', listener);

    this.destroyRef.onDestroy(() => {
      this.desktopQuery?.removeEventListener('change', listener);
    });
  }

  toggle(): void {
    this.setPreference(
      this.isCollapsed() ? 'expanded' : 'collapsed'
    );
  }

  setPreference(preference: SidebarPreference): void {
    this.preferenceState.set(preference);
    this.savePreference(preference);
  }

  private loadPreference(): SidebarPreference {
    try {
      const stored = this.document.defaultView
        ?.localStorage.getItem(this.storageKey);

      return this.isValidPreference(stored) ? stored : 'auto';
    } catch {
      return 'auto';
    }
  }

  private savePreference(preference: SidebarPreference): void {
    try {
      this.document.defaultView
        ?.localStorage.setItem(this.storageKey, preference);
    } catch {
      return;
    }
  }

  private isValidPreference(
    value: unknown
  ): value is SidebarPreference {
    return value === 'auto'
      || value === 'expanded'
      || value === 'collapsed';
  }
}
