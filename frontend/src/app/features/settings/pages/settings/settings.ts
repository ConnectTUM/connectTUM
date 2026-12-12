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

interface PreferenceOption<T> {
  label: string;
  value: T;
}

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

  protected logout(): void {
    this.auth.requestLogout();
  }

  private readonly themeService = inject(ThemeService);
  private readonly languageService = inject(LanguageService);
  private readonly transloco = inject(TranslocoService);

  protected readonly themePreference = this.themeService.preference;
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

  protected setTheme(preference: ThemePreference): void {
    this.themeService.setPreference(preference);
  }

  protected setLanguage(language: AppLanguage): void {
    this.languageService.setLanguage(language);
  }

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
