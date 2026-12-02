import { ApplicationConfig, provideBrowserGlobalErrorListeners, inject, provideAppInitializer} from '@angular/core';
import { provideRouter } from '@angular/router';
import { providePrimeNG } from 'primeng/config';
import { ConnectTUMPreset } from './core/theme/connecttum.preset';
import { routes } from './app.routes';
import { ThemeService } from './core/theme/theme.service';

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
    }),
  ]
};
