import { Component, inject } from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { Router } from '@angular/router';
import { MatchingStateService } from '../../../matching/data-access/matching-state.service';
import { Popover, PopoverModule } from 'primeng/popover';
import { NotificationStateService } from '../../data-access/notification-state.service';
import { NOTIFICATION_KINDS, KnownNotificationKind, NotificationResponse } from '../../data-access/notification.models';

/**
 * Presents the in-app inbox in the non-administrator header. The template's
 * bell toggles a PrimeNG popover attached to the document body. The popover
 * uses the latest shared snapshot when opened and the root state service owns
 * polling independently of the component's lifetime.
 *
 * The badge is hidden at zero and displays 99+ above 99. The button's
 * accessible label contains the full unread count. The panel announces
 * initial loading and errors as status messages, offers a list retry for
 * either failure category, and shows an empty message only after a
 * successful load with no items. Confirmed
 * rows can remain visible during refresh or after an error. Unread rows
 * have distinct highlighting and a separate read action. Request-backed
 * row actions, retry and load more are disabled while the service is busy.
 * Buttons retain visible keyboard focus styling.
 */
@Component({
  selector: 'app-notification-center',
  imports: [TranslocoDirective, PopoverModule],
  templateUrl: './notification-center.html',
  styleUrl: './notification-center.scss',
})
export class NotificationCenter {
  /** Shared inbox signals and actions used directly by the header template. */
  protected readonly state = inject(NotificationStateService);

  private readonly transloco = inject(TranslocoService);

  /**
   * Format the instant in the browser's local time zone using German or
   * British English conventions and a 24-hour clock. Fall back to the
   * original text on parse failure. The template keeps the original instant
   * in the time element's datetime attribute.
   */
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

  /**
   * Offer navigation only for known event kinds. Unknown kinds can still
   * be marked read through the separate acknowledgement button.
   */
  protected isActionable(kind: string): boolean {
    return NOTIFICATION_KINDS.includes(kind as KnownNotificationKind);
  }

  /**
   * Open My Groups for completion and the matching page for all other
   * recognized events. Destinations are fixed and chosen by kind. The
   * general pages load their current state, independently of any proposal
   * or group references carried by the event.
   */
  protected async openNotification(item: NotificationResponse, panel: Popover): Promise<void> {
    if (!this.isActionable(item.kind) || this.state.busy()) return;
    // Start the read acknowledgement before closing the panel. Navigation
    // and read persistence have independent outcomes.
    if (item.read_at === null) this.state.markAsRead(item.id);
    panel.hide();
    try {
      const completed = item.kind === 'match_completed';
      const navigated = await this.router.navigate([completed ? '/groups' : '/discover/study/matching']);
      // Request current matching state after successful matching navigation.
      // The service can skip this refresh if another matching operation is pending.
      if (navigated && !completed) this.matching.refresh();
    } catch {
      // Navigation errors are handled by the application router.
    }
  }

  /** Translate known event kinds and use a generic translation key for any newer or unrecognized kind. */
  protected labelKey(kind: string): string {
    return NOTIFICATION_KINDS.includes(kind as KnownNotificationKind)
      ? `notifications.kinds.${kind}` : 'notifications.kinds.unknown';
  }
}
