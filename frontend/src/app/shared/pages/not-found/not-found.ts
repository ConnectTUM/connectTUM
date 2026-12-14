import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { TranslocoDirective } from '@jsverse/transloco';

/**
 * Public client-side fallback for unmatched routes, rendered in the root outlet
 * outside both layouts. The translated page displays a 404 label and links to
 * `/`, where the study discovery redirect and its guards decide what opens.
 */
@Component({
  selector: 'app-not-found',
  imports: [
    RouterLink,
    ButtonModule,
    TranslocoDirective
  ],
  templateUrl: './not-found.html',
  styleUrl: './not-found.scss'
})

export class NotFound {}
