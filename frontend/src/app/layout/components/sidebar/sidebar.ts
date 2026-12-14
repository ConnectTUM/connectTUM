import { Component, computed, inject, input } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TooltipModule } from 'primeng/tooltip';
import {
  ADMIN_NAVIGATION_ITEMS,
  PRIMARY_NAVIGATION_ITEMS
} from '../../navigation/navigation.config';
import { SidebarService } from '../../services/sidebar.service';

/**
 * Renders the primary navigation and the administrator group when enabled by
 * the shell. In collapsed mode, links retain accessible names and use tooltips
 * for their hidden text. RouterLinkActive applies subset route matching and
 * marks matching links with `aria-current="page"`.
 */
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

  /** Controls whether the administration group is rendered. */
  readonly isAdmin = input(false);

  protected readonly primaryNavigationItems =
    PRIMARY_NAVIGATION_ITEMS;

  protected readonly adminNavigationItems =
    ADMIN_NAVIGATION_ITEMS;

  protected readonly isCollapsed =
    this.sidebarService.isCollapsed;

  /** Names the next toggle action for the accessible label and tooltip. */
  protected readonly toggleLabelKey = computed(() =>
    this.isCollapsed()
      ? 'navigation.expandSidebar'
      : 'navigation.collapseSidebar'
  );

  /** Updates the same collapse state that controls the shell grid width. */
  protected toggleSidebar(): void {
    this.sidebarService.toggle();
  }
}
