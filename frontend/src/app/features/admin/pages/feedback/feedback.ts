import { Component } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco'

/**
 * Placeholder for `/admin/feedback`, restricted to authenticated administrators
 * by the route guard. Transloco supplies the heading and description. The
 * page has no submitted feedback data or management actions.
 */
@Component({
  imports: [TranslocoDirective],
  selector: 'app-feedback',
  styleUrl: './feedback.scss',
  templateUrl: './feedback.html',
})
export class Feedback {}
