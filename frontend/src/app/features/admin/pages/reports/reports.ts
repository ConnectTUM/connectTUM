import { Component } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco'

@Component({
  imports: [TranslocoDirective],
  selector: 'app-reports',
  styleUrl: './reports.scss',
  templateUrl: './reports.html',
})
export class Reports {}
