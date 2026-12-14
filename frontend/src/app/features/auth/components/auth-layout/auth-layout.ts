import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { AppLanguage, LanguageService } from '../../../../core/i18n/language.service';

/**
 * Provides the branded card and router outlet shared by login, registration,
 * email verification and authenticated onboarding. The route table applies
 * each page's access policy. Child pages own their forms and use the shared
 * auth form styles for fields, feedback and actions.
 *
 * Transloco localizes the layout and its child pages. The layout and card
 * use application theme tokens that follow the document's effective theme.
 */
@Component({
  selector: 'app-auth-layout',
  imports: [RouterOutlet, TranslocoDirective],
  templateUrl: './auth-layout.html',
  styleUrl: './auth-layout.scss'
})
export class AuthLayout {
  private readonly languageService = inject(LanguageService);
  /** Selected English or German preference used by the language buttons. */
  protected readonly language = this.languageService.language;

  /** Delegates application-wide language changes and preference persistence. */
  protected setLanguage(language: AppLanguage): void {
    this.languageService.setLanguage(language);
  }
}
