/**
 * Checks authenticated inbox and read acknowledgement requests with
 * HttpTestingController and tests page and item validation with crafted
 * payloads. This boundary is the in-app HTTP contract.
 */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_MODE } from '../../../core/api/api-context';
import { NotificationApiService } from './notification-api.service';
import { NotificationResponse } from './notification.models';
import { isNotificationPage, isNotificationResponse } from './notification-response.validation';

const url = '/api/v1/notifications';
const item: NotificationResponse = {
  id: '550e8400-e29b-41d4-a716-446655440000', kind: 'match_proposed',
  payload: {}, created_at: '2026-12-13T10:00:00Z', read_at: null,
};
const page = { items: [item], unread_count: 42 };

describe('NotificationApiService', () => {
  let service: NotificationApiService;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(NotificationApiService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('retrieves an authenticated page with the global unread count', () => {
    const next = vi.fn();
    service.getNotifications().subscribe({ next });
    const req = http.expectOne({ method: 'GET', url: `${url}?limit=20&offset=0` });
    expect(req.request.context.get(AUTH_MODE)).toBe('required');
    expect(req.request.timeout).toBe(15_000);
    req.flush(page);
    expect(next).toHaveBeenCalledExactlyOnceWith(page);
  });

  it('supports explicit pagination', () => {
    service.getNotifications(10, 20).subscribe();
    http.expectOne(`${url}?limit=10&offset=20`).flush(page);
  });

  it('rejects invalid pagination without a request', () => {
    const error = vi.fn();
    service.getNotifications(101, -1).subscribe({ error });
    expect(error).toHaveBeenCalledOnce();
    http.expectNone(() => true);
  });

  it('marks a notification read using the authenticated PATCH endpoint', () => {
    const next = vi.fn();
    const read = { ...item, read_at: item.created_at };
    service.markAsRead(item.id).subscribe({ next });
    const req = http.expectOne({ method: 'PATCH', url: `${url}/${item.id}` });
    expect(req.request.body).toEqual({ read: true });
    expect(req.request.context.get(AUTH_MODE)).toBe('required');
    req.flush(read);
    expect(next).toHaveBeenCalledExactlyOnceWith(read);
  });

  it('rejects an unconfirmed read response', () => {
    const error = vi.fn();
    service.markAsRead(item.id).subscribe({ error });
    http.expectOne(`${url}/${item.id}`).flush(item);
    expect(error).toHaveBeenCalledOnce();
  });

  it('rejects malformed pages', () => {
    const error = vi.fn();
    service.getNotifications().subscribe({ error });
    http.expectOne(`${url}?limit=20&offset=0`).flush({ items: [], unread_count: -1 });
    expect(error).toHaveBeenCalledOnce();
  });

  it('propagates read failures without retrying', () => {
    const error = vi.fn();
    service.markAsRead(item.id).subscribe({ error });
    http.expectOne(`${url}/${item.id}`).flush({}, { status: 404, statusText: 'Not Found' });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
  });
});

describe('notification response validation', () => {
  it('accepts future notification kinds', () => {
    expect(isNotificationResponse({ ...item, kind: 'future_event' })).toBe(true);
  });
  it('rejects malformed payloads and timestamps', () => {
    expect(isNotificationResponse({ ...item, payload: [] })).toBe(false);
    expect(isNotificationResponse({ ...item, created_at: '2026-12-13T10:00:00' })).toBe(false);
  });
  it('rejects duplicate IDs and invalid counts', () => {
    expect(isNotificationPage({ ...page, items: [item, item] })).toBe(false);
    expect(isNotificationPage({ ...page, unread_count: 1.5 })).toBe(false);
    expect(isNotificationPage(page)).toBe(true);
  });
});
