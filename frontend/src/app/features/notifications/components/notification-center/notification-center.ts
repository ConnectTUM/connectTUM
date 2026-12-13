import { Component, inject } from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { Router } from '@angular/router';
import { MatchingStateService } from '../../../matching/data-access/matching-state.service';
import { Popover, PopoverModule } from 'primeng/popover';
import { NotificationStateService } from '../../data-access/notification-state.service';
import { NOTIFICATION_KINDS, KnownNotificationKind, NotificationResponse } from '../../data-access/notification.models';

@Component({
  selector: 'app-notification-center',
  imports: [TranslocoDirective, PopoverModule],
  templateUrl: './notification-center.html',
  styleUrl: './notification-center.scss',
})
export class NotificationCenter {
  protected readonly state = inject(NotificationStateService);

  private readonly transloco = inject(TranslocoService);

  protected formatTimestamp(value: string): string {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return value;
    const locale = this.transloco.getActiveLang() === 'de' ? 'de-DE' : 'en-GB';
    return new Intl.DateTimeFormat(locale, {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(date);
  }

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
