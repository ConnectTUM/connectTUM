import { Component, computed, inject, input } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TooltipModule } from 'primeng/tooltip';
import {
  ADMIN_NAVIGATION_ITEMS,
  PRIMARY_NAVIGATION_ITEMS
} from '../../navigation/navigation.config';
import { SidebarService } from '../../services/sidebar.service';

@Component({
  selector: 'app-sidebar',
  imports: [
    RouterLink,
    RouterLinkActive,
    TranslocoDirective,
    TooltipModule
  ],
  templateUrl: './sidebar.html',
  styleUrl: './sidebar.scss'
})
export class Sidebar {
  protected readonly sidebarService = inject(SidebarService);

  readonly isAdmin = input(false);

  protected readonly primaryNavigationItems =
    PRIMARY_NAVIGATION_ITEMS;

  protected readonly adminNavigationItems =
    ADMIN_NAVIGATION_ITEMS;

  protected readonly isCollapsed =
    this.sidebarService.isCollapsed;

  protected readonly toggleLabelKey = computed(() =>
    this.isCollapsed()
      ? 'navigation.expandSidebar'
      : 'navigation.collapseSidebar'
  );

  protected toggleSidebar(): void {
    this.sidebarService.toggle();
  }
}
