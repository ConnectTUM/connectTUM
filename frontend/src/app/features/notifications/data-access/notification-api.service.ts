import { HttpClient, HttpContext } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable, throwError } from 'rxjs';
import { API_BASE_URL } from '../../../core/api/api.config';
import { AUTH_MODE } from '../../../core/api/api-context';
import { NotificationPage, NotificationReadUpdate, NotificationResponse } from './notification.models';
import { isNotificationPage, isNotificationResponse } from './notification-response.validation';

/**
 * Authenticated HTTP transport for the recipient's in-app inbox. Both
 * endpoints validate unknown response bodies before emitting them.
 * The backend checks authentication and profile eligibility, and scopes
 * the list and update to the caller. Administrators bypass profile completion
 * on the server. The shared frontend inbox excludes them.
 *
 * HTTP errors and validation failures propagate through the observable.
 * The auth interceptor can replay the request once, including a PATCH,
 * after a structured `INVALID_ACCESS_TOKEN` 401 and bearer replacement
 * in the same generation. Ordinary transport errors go to the caller.
 *
 * The client supports listing and read acknowledgements. Browser push
 * enrollment is absent. Optional backend push subscription routes and
 * external delivery processing are independent of these in-app operations.
 */
@Injectable({ providedIn: 'root' })
export class NotificationApiService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_BASE_URL}/notifications`;

  /**
   * Read a page from `GET /api/v1/notifications` and the separate inbox-wide
   * unread count. Limit defaults to 20 and must be an integer from 1 to 100.
   * Offset defaults to zero and counts sorted rows to skip. The client
   * allows nonnegative safe integers for offset, and the backend caps it at
   * 2,147,483,647. Locally invalid arguments produce an observable error before HTTP.
   */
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

  /**
   * Send `{ read: true }` to `PATCH /api/v1/notifications/{id}`.
   * Require the returned record to match the requested ID and have a
   * read timestamp. The server retains the first timestamp on repeat
   * acknowledgements and returns HTTP 404 for absent or foreign IDs.
   */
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

  /**
   * Request bearer authorization and a 15-second HTTP timeout per request.
   * Time spent acquiring a token, replaying a request or reloading the inbox
   * after acknowledgement can extend the overall operation.
   */
  private options(): { context: HttpContext; timeout: number } {
    return { context: new HttpContext().set(AUTH_MODE, 'required'), timeout: 15_000 };
  }
}
