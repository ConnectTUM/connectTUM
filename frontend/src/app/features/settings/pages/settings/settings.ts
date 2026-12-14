import { Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../../../core/auth/auth.service';
import {
  TranslocoDirective,
  TranslocoService
} from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { SelectButtonModule } from 'primeng/selectbutton';
import { map } from 'rxjs';
import {
  ThemePreference,
  ThemeService
} from '../../../../core/theme/theme.service';
import {
  AppLanguage,
  LanguageService
} from '../../../../core/i18n/language.service';

/** Pairs display text with the stable preference value emitted by the selector. */
interface PreferenceOption<T> {
  label: string;
  value: T;
}

/**
 * Binds the Appearance and Language sections to browser-local preferences.
 * ThemeService and LanguageService own startup defaults, apply selections
 * immediately and attempt to persist them in local storage. These choices
 * are independent of the authenticated account's server-persisted profile.
 *
 * The Account section offers sign-out only. The route requires authentication
 * and profile readiness for students. Session recovery and navigation belong
 * to the root and auth service. The page has no account details, confirmation
 * dialog or pending and error UI for logout or preference changes.
 */
@Component({
  selector: 'app-settings',
  imports: [
    FormsModule,
    TranslocoDirective,
    SelectButtonModule,
    ButtonModule
  ],
  templateUrl: './settings.html',
  styleUrl: './settings.scss'
})
export class Settings {
  private readonly auth = inject(AuthService);

  /** Start sign-out directly. AuthService clears local access and owns asynchronous cleanup and recovery. */
  protected logout(): void {
    this.auth.requestLogout();
  }

  private readonly themeService = inject(ThemeService);
  private readonly languageService = inject(LanguageService);
  private readonly transloco = inject(TranslocoService);

  /** Show the selected preference. `system` stays selected as the effective light or dark theme changes. */
  protected readonly themePreference = this.themeService.preference;
  /** Show the selected application language, which can differ from a dictionary fallback. */
  protected readonly language = this.languageService.language;

  protected readonly themeOptions = this.createOptions<ThemePreference>([
    { label: 'settings.appearance.light', value: 'light' },
    { label: 'settings.appearance.dark', value: 'dark' },
    { label: 'settings.appearance.system', value: 'system' }
  ]);

  protected readonly languageOptions = this.createOptions<AppLanguage>([
    { label: 'language.english', value: 'en' },
    { label: 'language.german', value: 'de' }
  ]);

  /** Apply Light, Dark or System on selection, with no separate save step. */
  protected setTheme(preference: ThemePreference): void {
    this.themeService.setPreference(preference);
  }

  /** Apply English or German to the application, independently of profile language fields. */
  protected setLanguage(language: AppLanguage): void {
    this.languageService.setLanguage(language);
  }

  /**
   * Translate the label keys in selector order. Options start empty and labels
   * update with the active dictionary while the values bound through `ngModel`
   * stay stable. The view-scoped signal unsubscribes with the page.
   */
  private createOptions<T>(options: readonly PreferenceOption<T>[]) {
    return toSignal(
      this.transloco
        .selectTranslate(options.map(option => option.label))
        .pipe(
          map(labels =>
            options.map((option, index) => ({
              label: labels[index],
              value: option.value
            }))
          )
        ),
      { initialValue: [] as PreferenceOption<T>[] }
    );
  }
}
