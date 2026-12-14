import { Component, inject } from '@angular/core';
import { NetworkService } from '../../../core/network/network.service';
import { TranslocoDirective } from '@jsverse/transloco';

/**
 * Announces the browser's offline hint in a localized, polite live region.
 * The root mounts it outside the routed viewport, so it remains available
 * during navigation and session recovery. Its visibility follows NetworkService.
 */
@Component({
  selector: 'app-offline-banner',
  imports: [TranslocoDirective],
  templateUrl: './offline-banner.html',
  styleUrl: './offline-banner.scss'
})
export class OfflineBanner {
  protected readonly networkService = inject(NetworkService);
}
