import { HttpClient, HttpContext } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';

import { API_BASE_URL } from '../../../core/api/api.config';
import { AUTH_MODE } from '../../../core/api/api-context';
import { ProfileResponse, ProfileUpdate } from './profile.models';

/**
 * HTTP client for the authenticated account's `/api/v1/profiles/me` resource.
 * The auth interceptor supplies the bearer, and the backend derives the
 * profile ID from the resolved account. Both methods also serve incomplete
 * profiles during onboarding. ProfileService validates responses before
 * publishing them to shared state.
 */
@Injectable({
  providedIn: 'root',
})
export class ProfileApiService {
  private readonly http = inject(HttpClient);

  private readonly url = `${API_BASE_URL}/profiles/me`;
  /** Per HTTP attempt. Token acquisition or recovery can extend the total operation. */
  private readonly requestTimeout = 15_000;

  /** Requests the current snapshot with GET. Shared caching is owned by ProfileService. */
  getMyProfile(): Observable<ProfileResponse> {
    return this.http.get<ProfileResponse>(
      this.url,
      this.requestOptions()
    );
  }

  /** Sends the supplied fields as a PATCH body and returns the full server snapshot. */
  updateMyProfile(payload: ProfileUpdate): Observable<ProfileResponse> {
    return this.http.patch<ProfileResponse>(
      this.url,
      payload,
      this.requestOptions()
    );
  }

  /** Creates a fresh, mutable HTTP context for each call and opts into bearer handling. */
  private requestOptions(): { context: HttpContext; timeout: number } {
    return {
      context: new HttpContext().set(AUTH_MODE, 'required'),
      timeout: this.requestTimeout,
    };
  }
}
