import {
  ApplicationConfig,
  provideBrowserGlobalErrorListeners,
  inject,
  provideAppInitializer,
  isDevMode
} from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { providePrimeNG } from 'primeng/config';
import { ConnectTUMPreset } from './core/theme/connecttum.preset';
import { routes } from './app.routes';
import { ThemeService } from './core/theme/theme.service';
import {
  provideHttpClient,
  withInterceptors
} from '@angular/common/http';
import { provideTransloco } from '@jsverse/transloco';
import { TranslocoHttpLoader } from './core/i18n/transloco-loader';
import { LanguageService } from './core/i18n/language.service';
import { AuthLifecycleService } from './core/auth/auth-lifecycle.service';
import { AuthService } from './core/auth/auth.service';
import { ProfileService } from './features/profile/data-access/profile.service';
import { authInterceptor } from './core/auth/auth.interceptor';

declare const PRIMEUI_LICENSE_KEY: string;

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    providePrimeNG({
      // this check prevents ReferenceError during ng test
      license: typeof PRIMEUI_LICENSE_KEY !== 'undefined'
        ? PRIMEUI_LICENSE_KEY
        : '',
      theme: {
        preset: ConnectTUMPreset,
        options: {
          darkModeSelector: '.app-dark'
        }
      }
    }),
    provideAppInitializer(() => {
      inject(ThemeService);
      inject(LanguageService);
    }),
    provideAppInitializer(() => {
      inject(AuthLifecycleService);
      inject(ProfileService).start();
      inject(AuthService).restoreSession().subscribe({
        error: () => {
          // Recovery remains available through lifecycle events.
        },
      });
    }),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000'
    }),
    provideHttpClient(
      withInterceptors([authInterceptor])
    ),
    provideTransloco({
      config: {
        availableLangs: ['en', 'de'],
        defaultLang: 'en',
        fallbackLang: 'en',
        reRenderOnLangChange: true,
        prodMode: !isDevMode()
      },
      loader: TranslocoHttpLoader
    }),
  ]
};
