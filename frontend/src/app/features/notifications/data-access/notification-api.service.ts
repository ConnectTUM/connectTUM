import { HttpClient, HttpContext } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable, throwError } from 'rxjs';
import { API_BASE_URL } from '../../../core/api/api.config';
import { AUTH_MODE } from '../../../core/api/api-context';
import { NotificationPage, NotificationReadUpdate, NotificationResponse } from './notification.models';
import { isNotificationPage, isNotificationResponse } from './notification-response.validation';

@Injectable({ providedIn: 'root' })
export class NotificationApiService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/notifications`;

  getNotifications(limit = 20, offset = 0): Observable<NotificationPage> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
      return throwError(() => new Error('Invalid notification pagination'));
    }
    return this.http.get<unknown>(this.url, { ...this.options(), params: { limit, offset } }).pipe(
      map((value) => {
        if (!isNotificationPage(value)) throw new Error('Invalid notification API response');
        return value;
      }),
    );
  }

  markAsRead(id: string): Observable<NotificationResponse> {
    const payload: NotificationReadUpdate = { read: true };
    return this.http.patch<unknown>(`${this.url}/${encodeURIComponent(id)}`, payload, this.options()).pipe(
      map((value) => {
        if (!isNotificationResponse(value) || value.id !== id || value.read_at === null) {
          throw new Error('Invalid notification API response');
        }
        return value;
      }),
    );
  }

  private options(): { context: HttpContext; timeout: number } {
    return { context: new HttpContext().set(AUTH_MODE, 'required'), timeout: 15_000 };
  }
}
