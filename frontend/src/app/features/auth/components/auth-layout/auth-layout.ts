import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { AppLanguage, LanguageService } from '../../../../core/i18n/language.service';

@Component({
  selector: 'app-auth-layout',
  imports: [RouterOutlet, TranslocoDirective],
  templateUrl: './auth-layout.html',
  styleUrl: './auth-layout.scss'
})
export class AuthLayout {
  private readonly languageService = inject(LanguageService);
  protected readonly language = this.languageService.language;

  protected setLanguage(language: AppLanguage): void {
    this.languageService.setLanguage(language);
  }
}
