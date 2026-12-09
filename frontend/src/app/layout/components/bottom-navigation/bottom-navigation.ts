import { Component } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { PRIMARY_NAVIGATION_ITEMS } from '../../navigation/navigation.config';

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
