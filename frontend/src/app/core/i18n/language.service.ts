import { DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';

export type AppLanguage = 'en' | 'de';

@Injectable({ providedIn: 'root' })
export class LanguageService {
  private readonly document = inject(DOCUMENT);
  private readonly transloco = inject(TranslocoService);

  private readonly storageKey = 'connecttum.language';

  private readonly languageState = signal<AppLanguage>(
    this.loadPreference() ?? this.detectBrowserLanguage()
  );

  readonly language = this.languageState.asReadonly();

  constructor() {
    this.applyLanguage(this.language());
  }

  setLanguage(language: AppLanguage): void {
    this.languageState.set(language);
    this.savePreference(language);
    this.applyLanguage(language);
  }

  private applyLanguage(language: AppLanguage): void {
    this.transloco.setActiveLang(language);
    this.document.documentElement.lang = language;
  }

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
