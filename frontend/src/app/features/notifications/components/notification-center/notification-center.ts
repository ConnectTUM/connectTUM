import { DatePipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { Router } from '@angular/router';
import { MatchingStateService } from '../../../matching/data-access/matching-state.service';
import { Popover, PopoverModule } from 'primeng/popover';
import { NotificationStateService } from '../../data-access/notification-state.service';
import { NOTIFICATION_KINDS, KnownNotificationKind, NotificationResponse } from '../../data-access/notification.models';

@Component({
  selector: 'app-notification-center',
  imports: [DatePipe, TranslocoDirective, PopoverModule],
  templateUrl: './notification-center.html',
  styleUrl: './notification-center.scss',
})
export class NotificationCenter {
  protected readonly state = inject(NotificationStateService);

  private readonly router = inject(Router);
  private readonly matching = inject(MatchingStateService);

  protected isActionable(kind: string): boolean {
    return NOTIFICATION_KINDS.includes(kind as KnownNotificationKind);
  }

  protected async openNotification(item: NotificationResponse, panel: Popover): Promise<void> {
    if (!this.isActionable(item.kind) || this.state.busy()) return;
    if (item.read_at === null) this.state.markAsRead(item.id);
    panel.hide();
    try {
      const completed = item.kind === 'match_completed';
      const navigated = await this.router.navigate([completed ? '/groups' : '/discover/study/matching']);
      if (navigated && !completed) this.matching.refresh();
    } catch {
      // Navigation errors are handled by the application router.
    }
  }

  protected labelKey(kind: string): string {
    return NOTIFICATION_KINDS.includes(kind as KnownNotificationKind)
      ? `notifications.kinds.${kind}` : 'notifications.kinds.unknown';
  }
}
