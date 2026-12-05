import { TranslocoTestingModule } from '@jsverse/transloco';
import en from '../../../../public/i18n/en.json';
import de from '../../../../public/i18n/de.json';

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
