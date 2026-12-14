import { DOCUMENT, computed, DestroyRef, inject, Injectable, signal } from '@angular/core';

/** Persistable appearance choice, including the browser's system color scheme. */
export type ThemePreference = 'light' | 'dark' | 'system';

/** Effective color scheme after resolving the user's preference. */
export type ResolvedTheme = 'light' | 'dark';

/**
 * Owns the application appearance preference and applies the effective theme
 * to the document root. Startup restores a valid local value or follows the
 * system, using light when there is no browser media-query result. The host
 * document also applies the theme before Angular starts. The system preference
 * listener is removed with the service's injection context.
 */
@Injectable({
  providedIn: 'root'
})

export class ThemeService {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly storageKey = 'connecttum.theme';

  private readonly systemThemeQuery =
    this.document.defaultView?.matchMedia('(prefers-color-scheme: dark)');

  private readonly preferenceState = signal<ThemePreference>(
    this.loadPreference()
  );

  private readonly systemDarkState = signal(
    this.systemThemeQuery?.matches ?? false
  );

  /** Current selection for Settings, including `system` when selected. */
  readonly preference = this.preferenceState.asReadonly();

  /** Depends on live system changes only while the system preference is selected. */
  readonly resolvedTheme = computed<ResolvedTheme>(() => {
    const preference = this.preference();

    if (preference === 'system') {
      return this.systemDarkState() ? 'dark' : 'light';
    }

    return preference;
  });

  constructor() {
    this.applyTheme();

    // Keep the latest system value available even during an explicit light or dark choice.
    const listener = (event: MediaQueryListEvent) => {
      this.systemDarkState.set(event.matches);
      this.applyTheme();
    };

    this.systemThemeQuery?.addEventListener('change', listener);

    this.destroyRef.onDestroy(() => {
      this.systemThemeQuery?.removeEventListener('change', listener);
    });
  }

  /** Applies a preference immediately and attempts to persist it for the next startup. */
  setPreference(preference: ThemePreference): void {
    this.preferenceState.set(preference);
    this.savePreference(preference);
    this.applyTheme();
  }

  /** Synchronizes the class used by the PrimeNG dark-mode selector and app styles. */
  private applyTheme(): void {
    this.document.documentElement.classList.toggle(
      'app-dark',
      this.resolvedTheme() === 'dark'
    );
  }

  /** Uses `system` when the saved value is missing, invalid or unreadable. */
  private loadPreference(): ThemePreference {
    try {
      const stored = this.document.defaultView?.localStorage.getItem(
        this.storageKey
      );

      if (stored === 'light' || stored === 'dark' || stored === 'system') {
        return stored;
      }
    } catch {
      return 'system';
    }

    return 'system';
  }

  /** Storage failure leaves the in-memory preference and theme change in effect. */
  private savePreference(preference: ThemePreference): void {
    try {
      this.document.defaultView?.localStorage.setItem(
        this.storageKey,
        preference
      );
    } catch {
      return;
    }
  }
}
