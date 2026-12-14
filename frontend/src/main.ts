/**
 * Browser entry point. Bootstrap mounts the standalone App in the app-root
 * host from `frontend/src/index.html` using the providers in appConfig.
 * A rejected bootstrap promise is reported to the browser console.
 */
import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

bootstrapApplication(App, appConfig)
  .catch((err) => console.error(err));
