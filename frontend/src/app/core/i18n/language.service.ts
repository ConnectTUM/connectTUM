import { DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';

/** Application language choices configured for Transloco dictionaries. */
export type AppLanguage = 'en' | 'de';

/**
 * Owns the language preference used by the authentication layout and Settings.
 * Startup takes a supported local preference first, then the first supported
 * browser language, then English. Changes apply immediately in this app
 * instance and are persisted in local storage when available.
 *
 * This service sets the requested language before dictionaries load. Transloco
 * handles load failures and may activate its configured English fallback.
 * The preference signal and document language remain at the last selection
 * made through this service if Transloco falls back on its own.
 */
@Injectable({ providedIn: 'root' })
export class LanguageService {
  private readonly document = inject(DOCUMENT);
  private readonly transloco = inject(TranslocoService);

  private readonly storageKey = 'connecttum.language';

  private readonly languageState = signal<AppLanguage>(
    this.loadPreference() ?? this.detectBrowserLanguage()
  );

  /** Selected preference for UI controls, independent of dictionary load success. */
  readonly language = this.languageState.asReadonly();

  constructor() {
    this.applyLanguage(this.language());
  }

  /** Changes the in-memory preference, attempts persistence and applies the selection. */
  setLanguage(language: AppLanguage): void {
    this.languageState.set(language);
    this.savePreference(language);
    this.applyLanguage(language);
  }

  /** Updates Transloco and the root `lang` attribute for the requested language. */
  private applyLanguage(language: AppLanguage): void {
    this.transloco.setActiveLang(language);
    this.document.documentElement.lang = language;
  }

  /** Treats unavailable storage and unsupported stored values as absent preferences. */
  private loadPreference(): AppLanguage | null {
    try {
      const stored = this.document.defaultView?.localStorage.getItem(
        this.storageKey
      );

      return this.isSupportedLanguage(stored) ? stored : null;
    } catch {
      return null;
    }
  }

  /** Persists an explicit selection when possible, leaving storage failures local to this call. */
  private savePreference(language: AppLanguage): void {
    try {
      this.document.defaultView?.localStorage.setItem(
        this.storageKey,
        language
      );
    } catch {
      return;
    }
  }

  /** Checks browser preferences in order using the primary subtag of each locale. */
  private detectBrowserLanguage(): AppLanguage {
    const navigator = this.document.defaultView?.navigator;

    const preferredLanguages = navigator?.languages?.length
      ? navigator.languages
      : [navigator?.language ?? 'en'];

    for (const preferredLanguage of preferredLanguages) {
      const language = preferredLanguage.toLowerCase().split('-')[0];

      if (this.isSupportedLanguage(language)) {
        return language;
      }
    }

    return 'en';
  }

  private isSupportedLanguage(value: unknown): value is AppLanguage {
    return value === 'en' || value === 'de';
  }
}
