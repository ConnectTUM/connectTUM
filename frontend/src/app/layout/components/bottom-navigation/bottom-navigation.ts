import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { PRIMARY_NAVIGATION_ITEMS } from '../../navigation/navigation.config';

/**
 * Renders primary links in the shell's mobile navigation area below 768 px.
 * Short labels can carry the full label as an accessible description. Angular's
 * default subset matching supplies active styling and `aria-current="page"`,
 * so study discovery stays highlighted on the matching route.
 */
@Component({
  selector: 'app-bottom-navigation',
  imports: [
    RouterLink,
    RouterLinkActive,
    TranslocoDirective
  ],
  templateUrl: './bottom-navigation.html',
  styleUrl: './bottom-navigation.scss'
})
export class BottomNavigation {
  protected readonly navigationItems = PRIMARY_NAVIGATION_ITEMS;
}
