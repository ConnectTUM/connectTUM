/**
 * Exercises in-app inbox polling, acknowledgement, first-page expansion and
 * owner isolation with a mocked API and controlled session state. The API
 * fixture supplies the global unread count separately from the visible items.
 */
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../core/auth/auth.service';
import { NotificationApiService } from './notification-api.service';
import { NotificationPage, NotificationResponse } from './notification.models';
import { NotificationStateService } from './notification-state.service';

// The state tests use short fixture IDs because the mock client bypasses HTTP response validation.
const item: NotificationResponse = {
  id: 'notification', kind: 'match_proposed', payload: {}, created_at: '2026-12-13T12:00:00Z', read_at: null,
};
const page: NotificationPage = { items: [item], unread_count: 3 };

describe('NotificationStateService', () => {
  const user = signal<{ id: string; role: string } | null>(null);
  let generation: number;
  const api = { getNotifications: vi.fn(), markAsRead: vi.fn() };
  let service: NotificationStateService;

  beforeEach(() => {
    vi.resetAllMocks();
    user.set({ id: 'student', role: 'student' });
    generation = 1;
    api.getNotifications.mockReturnValue(of(page));
    TestBed.configureTestingModule({ providers: [
      { provide: NotificationApiService, useValue: api },
      { provide: AuthService, useValue: { currentUser: user, get sessionGeneration() { return generation; } } },
    ] });
    service = TestBed.inject(NotificationStateService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  it('loads notifications and the global unread count', () => {
    TestBed.tick();
    expect(api.getNotifications).toHaveBeenCalledWith(20, 0);
    expect(service.notifications()).toEqual([item]);
    expect(service.unreadCount()).toBe(3);
    expect(service.loaded()).toBe(true);
  });

  // Synchronize Angular’s ownership effect under fake timers and advance time on both sides of
  // logout to check interval cleanup.
  it('polls and stops polling after logout', () => {
    vi.useFakeTimers();
    TestBed.tick();
    vi.advanceTimersByTime(15_000);
    expect(api.getNotifications).toHaveBeenCalledTimes(2);
    user.set(null);
    TestBed.tick();
    vi.advanceTimersByTime(30_000);
    expect(api.getNotifications).toHaveBeenCalledTimes(2);
    expect(service.notifications()).toEqual([]);
    expect(service.unreadCount()).toBe(0);
  });

  it('preserves confirmed notifications after a failed refresh', () => {
    TestBed.tick();
    api.getNotifications.mockReturnValue(throwError(() => new Error('network')));
    service.refresh();
    expect(service.notifications()).toEqual([item]);
    expect(service.error()).toBe('load');
  });

  // Hold the acknowledgement open while another acknowledgement and a refresh are attempted.
  // Supply a follow-up count that differs from a local decrement to verify reconciliation.
  it('serializes read mutations and reconciles the unread count', () => {
    TestBed.tick();
    const response = new Subject<NotificationResponse>();
    const read = { ...item, read_at: item.created_at };
    api.markAsRead.mockReturnValue(response);
    service.markAsRead(item.id);
    service.markAsRead(item.id);
    service.refresh();
    expect(api.markAsRead).toHaveBeenCalledTimes(1);
    expect(api.getNotifications).toHaveBeenCalledTimes(1);
    expect(service.notifications()).toEqual([item]);
    api.getNotifications.mockReturnValue(of({ items: [read], unread_count: 4 }));
    response.next(read);
    response.complete();
    expect(service.notifications()).toEqual([read]);
    expect(service.unreadCount()).toBe(4);
  });

  it('reloads a larger first page instead of appending shifted offsets', () => {
    const items = Array.from({ length: 20 }, (_, index) => ({ ...item, id: String(index) }));
    api.getNotifications.mockReturnValue(of({ items, unread_count: 20 }));
    TestBed.tick();
    service.loadMore();
    expect(api.getNotifications).toHaveBeenLastCalledWith(40, 0);
    expect(service.hasMore()).toBe(false);
  });

  // Deliver the old page after changing identity and generation, before synchronizing the new
  // owner’s effect. This separates callback rejection from cancellation during effect cleanup.
  it('rejects responses from a superseded session', () => {
    const response = new Subject<NotificationPage>();
    api.getNotifications.mockReturnValue(response);
    TestBed.tick();
    generation++;
    user.set({ id: 'other', role: 'student' });
    response.next(page);
    expect(service.notifications()).toEqual([]);
    api.getNotifications.mockReturnValue(of({ items: [], unread_count: 0 }));
    TestBed.tick();
    expect(service.unreadCount()).toBe(0);
  });

  it('does not poll for administrators', () => {
    user.set({ id: 'admin', role: 'admin' });
    TestBed.tick();
    expect(api.getNotifications).not.toHaveBeenCalled();
  });
});
