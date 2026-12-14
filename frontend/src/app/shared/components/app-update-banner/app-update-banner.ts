import { Component, inject } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { AppUpdateService } from '../../../core/pwa/app-update.service';
import { NetworkService } from '../../../core/network/network.service';
import { TranslocoDirective } from '@jsverse/transloco';

/**
 * Presents service worker version readiness or a reload-required recovery
 * notice. Recovery takes precedence when both signals are set. The root keeps
 * this localized, polite live region outside the routed viewport. Both
 * actions reload the page and are disabled while the browser reports offline.
 */
@Component({
  selector: 'app-update-banner',
  imports: [
    ButtonModule,
    TranslocoDirective
  ],
  templateUrl: './app-update-banner.html',
  styleUrl: './app-update-banner.scss'
})
export class AppUpdateBanner {
  protected readonly appUpdateService = inject(AppUpdateService);
  protected readonly networkService = inject(NetworkService);
}
