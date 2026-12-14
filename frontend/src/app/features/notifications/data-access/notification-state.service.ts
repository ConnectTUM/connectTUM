import { computed, effect, inject, Injectable, NgZone, signal, untracked } from '@angular/core';
import { Subscription, switchMap, tap } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { NotificationApiService } from './notification-api.service';
import { NotificationResponse } from './notification.models';

/** Initial first-page limit and increment for each successful expansion. */
const PAGE_SIZE = 20;
/** Maximum number of recent records the shared inbox can show. */
const MAX_LOADED = 100;

/**
 * Root owner of the in-app inbox for the authenticated session, excluding
 * administrators. The header uses it for the badge and popover. The matching
 * page correlates loaded decline, cancellation and expiry events with the
 * previous proposal ID when the same request returns to searching.
 * Matching and notifications refresh independently. The matching API owns
 * proposal status. Lifecycle feedback can arrive later or be absent if the
 * relevant event falls outside the currently loaded first page.
 */
@Injectable({ providedIn: 'root' })
export class NotificationStateService {
  private readonly auth = inject(AuthService);
  private readonly api = inject(NotificationApiService);
  private readonly zone = inject(NgZone);
  /** Scope both confirmed data and pending operations to the account and session generation. */
  private readonly owner = computed(() => {
    const user = this.auth.currentUser();
    return user && user.role !== 'admin' ? `${user.id}:${this.auth.sessionGeneration}` : null;
  });
  private readonly loadedOwner = signal<string | null>(null);
  private readonly snapshot = signal<NotificationResponse[]>([]);
  private readonly count = signal(0);
  private readonly pending = signal(false);
  private readonly failure = signal<'load' | 'mutation' | null>(null);
  private readonly more = signal(false);
  private readonly initialized = signal(false);
  private limit = PAGE_SIZE;
  private request = new Subscription();

  /** Confirmed first page, with a returned read acknowledgement applied when available. */
  readonly notifications = computed(() => this.ownsState() ? this.snapshot() : []);
  /** Last inbox-wide unread total returned by a successful list request. */
  readonly unreadCount = computed(() => this.ownsState() ? this.count() : 0);
  /** Covers every list request and the entire acknowledgement and reload sequence. */
  readonly busy = computed(() => this.ownsState() && this.pending());
  /** True after the first successful list response for this owner, including an empty page. */
  readonly loaded = computed(() => this.ownsState() && this.initialized());
  /** Classifies failures by operation. A failed reload after a PATCH is a mutation error. */
  readonly error = computed(() => this.ownsState() ? this.failure() : null);
  /** A full page below the cap can be expanded. This is inferred from the page length. */
  readonly hasMore = computed(() => this.ownsState() && this.more());

  constructor() {
    effect(onCleanup => {
      const owner = this.owner();
      // Only track the owner in this effect. Reset the old list, badge
      // and paging state before the first read for a new eligible session.
      untracked(() => {
        this.request.unsubscribe();
        this.loadedOwner.set(owner);
        this.snapshot.set([]);
        this.count.set(0);
        this.pending.set(false);
        this.failure.set(null);
        this.more.set(false);
        this.initialized.set(false);
        this.limit = PAGE_SIZE;
        if (owner) this.refresh();
      });
      if (!owner) return;
      // Poll every 15 seconds while this owner is eligible, whether the
      // popover is open or closed. Browser throttling can delay ticks.
      // Auth recovery can change the owner and restart polling. This service
      // has no direct visibility or connectivity triggers or pauses.
      const timer = this.zone.runOutsideAngular(() => setInterval(() => {
        this.zone.run(() => this.refresh());
      }, 15_000));
      onCleanup(() => {
        // Release the previous owner's timer and subscription on owner change
        // or service destruction.
        clearInterval(timer);
        this.request.unsubscribe();
      });
    });
  }

  /** Read the current first-page window on owner initialization, a poll tick or explicit retry. */
  refresh(): void { this.load(this.limit); }

  /**
   * Expand the first page by 20 up to 100. Keeping offset zero lets the
   * replacement page include newly arrived records in server order.
   * A failing expansion preserves the last successfully loaded limit.
   */
  loadMore(): void {
    if (this.hasMore()) this.load(Math.min(this.limit + PAGE_SIZE, MAX_LOADED));
  }

  /**
   * Acknowledge one loaded unread record once the service is idle. Serialize
   * the PATCH and follow-up list request with all other actions, including
   * polling. Overlapping actions are skipped. After an error, a fresh read
   * can reconcile the inbox and an item still shown as unread can be acknowledged again.
   */
  markAsRead(id: string): void {
    if (!this.ownsState() || this.pending() || !this.snapshot().some(item => item.id === id && item.read_at === null)) return;
    const valid = this.guard();
    this.pending.set(true);
    this.request = this.api.markAsRead(id).pipe(
      tap(item => {
        // Use the server's acknowledgement to update the row. The count
        // stays at its last confirmed value until the list response arrives.
        if (valid()) this.snapshot.update(items => items.map(previous => previous.id === id ? item : previous));
      }),
      switchMap(() => this.api.getNotifications(this.limit, 0)),
    ).subscribe({
      next: page => {
        if (valid()) this.apply(page.items, page.unread_count, this.limit);
      },
      error: () => {
        if (!valid()) return;
        // A failed reload keeps any acknowledgement already applied. A
        // later list read reconciles the count and an uncertain PATCH outcome.
        this.failure.set('mutation');
        this.pending.set(false);
      },
    });
  }

  /** Leave the last confirmed page, count and limit available on a failed list request. */
  private load(limit: number): void {
    if (!this.ownsState() || this.pending()) return;
    const valid = this.guard();
    this.pending.set(true);
    this.request = this.api.getNotifications(limit, 0).subscribe({
      next: page => {
        if (valid()) this.apply(page.items, page.unread_count, limit);
      },
      error: () => {
        if (!valid()) return;
        this.failure.set('load');
        this.pending.set(false);
      },
    });
  }

  /**
   * Replace the visible window and unread count with the latest list response,
   * keeping one row per ID in server order. A full window below the cap enables
   * expansion even if it happens to contain the last record. A successful
   * list clears errors and becomes the basis for the next poll.
   */
  private apply(items: NotificationResponse[], count: number, limit: number): void {
    this.limit = limit;
    this.snapshot.set([...new Map(items.map(item => [item.id, item])).values()]);
    this.count.set(count);
    this.more.set(items.length >= limit && limit < MAX_LOADED);
    this.initialized.set(true);
    this.failure.set(null);
    this.pending.set(false);
  }

  /**
   * Expose and update data only for the owner assigned by the effect.
   * Check the current generation directly because the auth counter is a
   * plain getter and the computed owner key can still be cached.
   */
  private ownsState(): boolean {
    const owner = this.owner();
    return owner !== null && owner === this.loadedOwner() && owner.endsWith(`:${this.auth.sessionGeneration}`);
  }

  /** Capture the session at dispatch so callbacks from superseded sessions cannot publish state. */
  private guard(): () => boolean {
    const owner = this.owner();
    const generation = this.auth.sessionGeneration;
    return () => this.ownsState() && owner === this.owner() && generation === this.auth.sessionGeneration;
  }
}
