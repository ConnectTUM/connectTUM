import { HttpClient, HttpContext } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';

import { API_BASE_URL } from '../../../core/api/api.config';
import { AUTH_MODE } from '../../../core/api/api-context';
import { ProfileResponse, ProfileUpdate } from './profile.models';

@Injectable({
  providedIn: 'root',
})
export class ProfileApiService {
  private readonly http = inject(HttpClient);

  private readonly url = `${API_BASE_URL}/profiles/me`;
  private readonly requestTimeout = 15_000;

  getMyProfile(): Observable<ProfileResponse> {
    return this.http.get<ProfileResponse>(
      this.url,
      this.requestOptions()
    );
  }

  updateMyProfile(payload: ProfileUpdate): Observable<ProfileResponse> {
    return this.http.patch<ProfileResponse>(
      this.url,
      payload,
      this.requestOptions()
    );
  }

  private requestOptions(): { context: HttpContext; timeout: number } {
    return {
      context: new HttpContext().set(AUTH_MODE, 'required'),
      timeout: this.requestTimeout,
    };
  }
}
