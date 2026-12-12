import { Component, inject } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { AppUpdateService } from '../../../core/pwa/app-update.service';
import { NetworkService } from '../../../core/network/network.service';
import { TranslocoDirective } from '@jsverse/transloco';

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
