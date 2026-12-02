import { DOCUMENT, computed, DestroyRef, inject, Injectable, signal } from '@angular/core';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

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

  readonly preference = this.preferenceState.asReadonly();

  readonly resolvedTheme = computed<ResolvedTheme>(() => {
    const preference = this.preference();

    if (preference === 'system') {
      return this.systemDarkState() ? 'dark' : 'light';
    }

    return preference;
  });

  constructor() {
    this.applyTheme();

    const listener = (event: MediaQueryListEvent) => {
      this.systemDarkState.set(event.matches);
      this.applyTheme();
    };

    this.systemThemeQuery?.addEventListener('change', listener);

    this.destroyRef.onDestroy(() => {
      this.systemThemeQuery?.removeEventListener('change', listener);
    });
  }

  setPreference(preference: ThemePreference): void {
    this.preferenceState.set(preference);
    this.savePreference(preference);
    this.applyTheme();
  }

  private applyTheme(): void {
    this.document.documentElement.classList.toggle(
      'app-dark',
      this.resolvedTheme() === 'dark'
    );
  }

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
