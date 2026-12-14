/**
 * Shared translation setup for component and route fixtures. It uses the
 * checked-in dictionaries so localized rendering can be exercised without
 * dictionary HTTP requests.
 */
import { TranslocoTestingModule } from '@jsverse/transloco';
import en from '../../../../public/i18n/en.json';
import de from '../../../../public/i18n/de.json';

/**
 * Preloads both supported languages with English as the default and fallback.
 * Fixtures can switch languages using the normal Transloco service.
 */
export function getTranslocoTestingModule() {
  return TranslocoTestingModule.forRoot({
    langs: {
      en,
      de
    },
    translocoConfig: {
      availableLangs: ['en', 'de'],
      defaultLang: 'en',
      fallbackLang: 'en',
      reRenderOnLangChange: true
    },
    preloadLangs: true
  });
}
