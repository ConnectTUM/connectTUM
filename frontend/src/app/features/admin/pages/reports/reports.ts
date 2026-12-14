import { Component } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco'

/**
 * Placeholder for `/admin/reports`, restricted to authenticated administrators
 * by the route guard. Transloco supplies the heading and description. The
 * page has no report data or moderation actions.
 */
@Component({
  imports: [TranslocoDirective],
  selector: 'app-reports',
  styleUrl: './reports.scss',
  templateUrl: './reports.html',
})
export class Reports {}
