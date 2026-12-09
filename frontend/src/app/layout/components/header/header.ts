import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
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
    RouterLink,
    TranslocoDirective,
    MenuModule,
    TooltipModule
  ],
  templateUrl: './header.html',
  styleUrl: './header.scss'
})
export class Header {
  private readonly pageTitleService = inject(PageTitleService);
  private readonly transloco = inject(TranslocoService);

  readonly isAdmin = input(false);

  protected readonly titleKey = this.pageTitleService.titleKey;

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
