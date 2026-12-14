/**
 * Exercises unread badge rendering and notification action delegation with
 * state, router and matching doubles. The fixture supplies an empty list and
 * invokes item actions directly, so it checks selected behavior without opening
 * or driving the populated popover.
 */
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Popover } from 'primeng/popover';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';
import { MatchingStateService } from '../../../matching/data-access/matching-state.service';
import { NotificationResponse } from '../../data-access/notification.models';
import { NotificationStateService } from '../../data-access/notification-state.service';
import { NotificationCenter } from './notification-center';

const unread: NotificationResponse = {
  id: 'a7e42e2d-3b01-4db4-9f22-3a4b09f08e91',
  kind: 'match_proposed',
  payload: {},
  created_at: '2026-12-13T12:00:00Z',
  read_at: null,
};

describe('NotificationCenter', () => {
  let fixture: ComponentFixture<NotificationCenter>;
  const count = signal(0);
  const busy = signal(false);
  const markAsRead = vi.fn();
  const navigate = vi.fn();
  const refresh = vi.fn();
  const hide = vi.fn();
  const panel = { hide } as unknown as Popover;

  beforeEach(async () => {
    vi.resetAllMocks();
    navigate.mockResolvedValue(true);
    count.set(0);
    busy.set(false);
    await TestBed.configureTestingModule({
      imports: [NotificationCenter, getTranslocoTestingModule()],
      providers: [
        { provide: Router, useValue: { navigate } },
        { provide: MatchingStateService, useValue: { refresh } },
        { provide: NotificationStateService, useValue: {
          unreadCount: count, busy, notifications: signal([]), loaded: signal(true),
          error: signal(null), hasMore: signal(false), markAsRead,
        } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(NotificationCenter);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  function badge(): HTMLElement | null {
    return (fixture.nativeElement as HTMLElement).querySelector('.notification-badge');
  }

  // Call the component’s notification handler with a supplied item and a popover hide spy. Router
  // promise outcomes control whether matching refresh is requested.
  function open(item: NotificationResponse): Promise<void> {
    return (fixture.componentInstance as unknown as {
      openNotification(item: NotificationResponse, panel: Popover): Promise<void>;
    }).openNotification(item, panel);
  }

  it('hides the badge when there are no unread notifications', () => {
    expect(badge()).toBeNull();
  });

  it('displays the unread count and accessible label', () => {
    count.set(4);
    fixture.detectChanges();
    expect(badge()?.textContent?.trim()).toBe('4');
    expect((fixture.nativeElement as HTMLElement).querySelector('.notification-toggle')?.getAttribute('aria-label')).toBe('Notifications (4)');
  });

  it('caps the visual badge without truncating the accessible count', () => {
    count.set(105);
    fixture.detectChanges();
    expect(badge()?.textContent?.trim()).toBe('99+');
    expect((fixture.nativeElement as HTMLElement).querySelector('.notification-toggle')?.getAttribute('aria-label')).toBe('Notifications (105)');
  });

  it('marks an unread matching notification and navigates to matching', async () => {
    await open(unread);
    expect(markAsRead).toHaveBeenCalledExactlyOnceWith(unread.id);
    expect(hide).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/discover/study/matching']);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('opens My Groups for completed matches without refreshing matching', async () => {
    await open({ ...unread, kind: 'match_completed' });
    expect(markAsRead).toHaveBeenCalledExactlyOnceWith(unread.id);
    expect(hide).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/groups']);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('does not mark an already read notification again', async () => {
    await open({ ...unread, read_at: unread.created_at });
    expect(markAsRead).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledOnce();
  });

  it('does not navigate for unknown notification kinds', async () => {
    await open({ ...unread, kind: 'future_event', payload: { url: 'https://example.com' } });
    expect(markAsRead).not.toHaveBeenCalled();
    expect(hide).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('blocks matching actions while busy', async () => {
    busy.set(true);
    await open(unread);
    expect(markAsRead).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not refresh matching after cancelled navigation', async () => {
    navigate.mockResolvedValue(false);
    await open(unread);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('handles rejected navigation without refreshing matching', async () => {
    navigate.mockRejectedValue(new Error('Navigation failed'));
    await expect(open(unread)).resolves.toBeUndefined();
    expect(refresh).not.toHaveBeenCalled();
  });
});
