import { computed, effect, inject, Injectable, NgZone, signal, untracked } from '@angular/core';
import { Subscription, switchMap, tap } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { NotificationApiService } from './notification-api.service';
import { NotificationResponse } from './notification.models';

const PAGE_SIZE = 20;
const MAX_LOADED = 100;

@Injectable({ providedIn: 'root' })
export class NotificationStateService {
  private readonly auth = inject(AuthService);
  private readonly api = inject(NotificationApiService);
  private readonly zone = inject(NgZone);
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

  readonly notifications = computed(() => this.ownsState() ? this.snapshot() : []);
  readonly unreadCount = computed(() => this.ownsState() ? this.count() : 0);
  readonly busy = computed(() => this.ownsState() && this.pending());
  readonly loaded = computed(() => this.ownsState() && this.initialized());
  readonly error = computed(() => this.ownsState() ? this.failure() : null);
  readonly hasMore = computed(() => this.ownsState() && this.more());

  constructor() {
    effect(onCleanup => {
      const owner = this.owner();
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
      const timer = this.zone.runOutsideAngular(() => setInterval(() => {
        this.zone.run(() => this.refresh());
      }, 15_000));
      onCleanup(() => {
        clearInterval(timer);
        this.request.unsubscribe();
      });
    });
  }

  refresh(): void { this.load(this.limit); }

  loadMore(): void {
    if (this.hasMore()) this.load(Math.min(this.limit + PAGE_SIZE, MAX_LOADED));
  }

  markAsRead(id: string): void {
    if (!this.ownsState() || this.pending() || !this.snapshot().some(item => item.id === id && item.read_at === null)) return;
    const valid = this.guard();
    this.pending.set(true);
    this.request = this.api.markAsRead(id).pipe(
      tap(item => {
        if (valid()) this.snapshot.update(items => items.map(previous => previous.id === id ? item : previous));
      }),
      switchMap(() => this.api.getNotifications(this.limit, 0)),
    ).subscribe({
      next: page => {
        if (valid()) this.apply(page.items, page.unread_count, this.limit);
      },
      error: () => {
        if (!valid()) return;
        this.failure.set('mutation');
        this.pending.set(false);
      },
    });
  }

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

  private apply(items: NotificationResponse[], count: number, limit: number): void {
    this.limit = limit;
    this.snapshot.set([...new Map(items.map(item => [item.id, item])).values()]);
    this.count.set(count);
    this.more.set(items.length >= limit && limit < MAX_LOADED);
    this.initialized.set(true);
    this.failure.set(null);
    this.pending.set(false);
  }

  private ownsState(): boolean {
    const owner = this.owner();
    return owner !== null && owner === this.loadedOwner() && owner.endsWith(`:${this.auth.sessionGeneration}`);
  }

  private guard(): () => boolean {
    const owner = this.owner();
    const generation = this.auth.sessionGeneration;
    return () => this.ownsState() && owner === this.owner() && generation === this.auth.sessionGeneration;
  }
}
