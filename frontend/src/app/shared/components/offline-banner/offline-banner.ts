import { Component, inject } from '@angular/core';
import { NetworkService } from '../../../core/network/network.service';
import { TranslocoDirective } from '@jsverse/transloco';

@Component({
  selector: 'app-offline-banner',
  imports: [TranslocoDirective],
  templateUrl: './offline-banner.html',
  styleUrl: './offline-banner.scss'
})
export class OfflineBanner {
  protected readonly networkService = inject(NetworkService);
}
