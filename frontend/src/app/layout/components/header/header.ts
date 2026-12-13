import { NotificationCenter } from '../../../features/notifications/components/notification-center/notification-center';
import { Component, computed, inject, input, output } from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { toSignal } from '@angular/core/rxjs-interop';
import { MenuItem } from 'primeng/api';
import { MenuModule } from 'primeng/menu';
import { TooltipModule } from 'primeng/tooltip';
import { ADMIN_NAVIGATION_ITEMS } from '../../navigation/navigation.config';
import { PageTitleService } from '../../services/page-title.service';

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

  readonly isAdmin = input(false);
  readonly logoutRequested = output<void>();

  protected readonly titleKey = this.pageTitleService.titleKey;

  private readonly accountMenuLabels = toSignal(
    this.transloco.selectTranslate(['navigation.profile', 'common.logout']),
    {
      initialValue: [] as string[]
    }
  );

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

  private readonly administrationMenuLabels = toSignal(
    this.transloco.selectTranslate([
      'navigation.adminNavigation',
      ...ADMIN_NAVIGATION_ITEMS.map(item => item.labelKey)
    ]),
    {
      initialValue: [] as string[]
    }
  );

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
