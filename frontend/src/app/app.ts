import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { OfflineBanner } from './shared/components/offline-banner/offline-banner';
import { AppUpdateBanner } from './shared/components/app-update-banner/app-update-banner';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, OfflineBanner, AppUpdateBanner],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {}
