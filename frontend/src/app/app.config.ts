import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';
import { providePrimeNG } from 'primeng/config';
import { ConnectTUMPreset } from './core/theme/connecttum.preset';
import { routes } from './app.routes';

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
    })
  ]
};
