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

/** Build-time PrimeUI license define supplied by the Angular CLI wrapper. */
declare const PRIMEUI_LICENSE_KEY: string;

/**
 * Configures the application-wide injector used by the standalone bootstrap.
 * Provider registration makes dependencies available for resolution. Services
 * are instantiated when first resolved, including by the explicit initializer
 * injections below.
 *
 * The two application initializer callbacks return void. Angular runs them
 * in registration order in the application injection context before creating
 * App. Angular waits for promises or observables returned by initializers.
 * Here, the second initializer subscribes internally, allowing restoration
 * to proceed while Angular creates the root view.
 */
export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // The router starts its default non-blocking initial navigation at root bootstrap.
    provideRouter(routes),
    providePrimeNG({
      // The test runner can omit the build-time define.
      license: typeof PRIMEUI_LICENSE_KEY !== 'undefined'
        ? PRIMEUI_LICENSE_KEY
        : '',
      theme: {
        preset: ConnectTUMPreset,
        options: {
          // ThemeService applies this class to the document root.
          darkModeSelector: '.app-dark'
        }
      }
    }),
    provideAppInitializer(() => {
      // Their constructors apply the initial theme and active language synchronously.
      inject(ThemeService);
      inject(LanguageService);
    }),
    provideAppInitializer(() => {
      // Set up lifecycle listeners and enable profile tracking before starting
      // session restoration. Profile loading reacts to authenticated ownership.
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
      // Register in supported browsers when the app becomes stable or after 30 seconds.
      registrationStrategy: 'registerWhenStable:30000'
    }),
    // Feature clients and the translation loader share HttpClient with Angular's
    // default Fetch backend. The functional interceptor runs in the request pipeline.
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
      // Transloco loads dictionary assets through HttpClient as needed.
      loader: TranslocoHttpLoader
    }),
  ]
};
