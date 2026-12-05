import { Component } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco'

@Component({
  imports: [TranslocoDirective],
  selector: 'app-settings',
  styleUrl: './settings.scss',
  templateUrl: './settings.html',
})
export class Settings {}
