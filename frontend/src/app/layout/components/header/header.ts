import { NotificationCenter } from '../../../features/notifications/components/notification-center/notification-center';
import { Component, computed, inject, input, output } from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { toSignal } from '@angular/core/rxjs-interop';
import { MenuItem } from 'primeng/api';
import { MenuModule } from 'primeng/menu';
import { TooltipModule } from 'primeng/tooltip';
import { ADMIN_NAVIGATION_ITEMS } from '../../navigation/navigation.config';
import { PageTitleService } from '../../services/page-title.service';

/**
 * Translates the active route title and hosts the account menu on every shell
 * page. Each popup is attached to the document body and toggled by a labeled
 * button. The account menu links to the guarded profile page and delegates
 * logout to the shell.
 *
 * The mobile administration popup uses the same destinations as the desktop
 * sidebar. For non-administrators, the header mounts the in-app notification
 * center for unread state and notification actions.
 */
@Component({
  selector: 'app-header',
  imports: [
    TranslocoDirective,
    MenuModule,
    TooltipModule,
    NotificationCenter
  ],
  templateUrl: './header.html',
  styleUrl: './header.scss'
})
export class Header {
  private readonly pageTitleService = inject(PageTitleService);
  private readonly transloco = inject(TranslocoService);

  /** Selects role-specific header actions. The router guards enforce page access. */
  readonly isAdmin = input(false);

  /** Emitted when the user chooses the account menu's logout action. */
  readonly logoutRequested = output<void>();

  protected readonly titleKey = this.pageTitleService.titleKey;

  // Follow the active language, with a component-lifetime subscription from toSignal.
  private readonly accountMenuLabels = toSignal(
    this.transloco.selectTranslate(['navigation.profile', 'common.logout']),
    {
      initialValue: [] as string[]
    }
  );

  /** Supplies the account actions once Transloco has emitted both labels. */
  protected readonly accountMenuItems = computed<MenuItem[]>(() => {
    const labels = this.accountMenuLabels();

    if (labels.length !== 2) {
      return [];
    }

    return [
      {
        label: labels[0],
        icon: 'pi pi-user',
        routerLink: '/profile'
      },
      { separator: true },
      {
        label: labels[1],
        icon: 'pi pi-sign-out',
        command: () => this.logoutRequested.emit()
      }
    ];
  });

  // Keep the group label first, followed by destination labels in configuration order.
  private readonly administrationMenuLabels = toSignal(
    this.transloco.selectTranslate([
      'navigation.adminNavigation',
      ...ADMIN_NAVIGATION_ITEMS.map(item => item.labelKey)
    ]),
    {
      initialValue: [] as string[]
    }
  );

  /** Builds the localized menu group once all destination labels are available. */
  protected readonly administrationMenuItems = computed<MenuItem[]>(() => {
    const labels = this.administrationMenuLabels();

    if (labels.length !== ADMIN_NAVIGATION_ITEMS.length + 1) {
      return [];
    }

    return [
      {
        label: labels[0],
        items: ADMIN_NAVIGATION_ITEMS.map((item, index) => ({
          label: labels[index + 1],
          icon: item.icon,
          routerLink: item.route
        }))
      }
    ];
  });
}
