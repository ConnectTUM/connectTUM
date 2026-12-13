import { HttpClient, HttpContext, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';

import { API_BASE_URL } from '../api/api.config';
import { AUTH_MODE, AuthMode } from '../api/api-context';
import {
  AuthResponse,
  CurrentUserResponse,
  LoginRequest,
  RegisterRequest,
  ResendCodeRequest,
  VerificationCodeResponse,
  VerifyEmailRequest,
} from './auth.models';

@Injectable({
  providedIn: 'root',
})
export class AuthApiService {
  private readonly http = inject(HttpClient);

  private readonly baseUrl = `${API_BASE_URL}/auth`;
  private readonly requestTimeout = 15_000;

  register(payload: RegisterRequest): Observable<VerificationCodeResponse> {
    return this.http.post<VerificationCodeResponse>(
      `${this.baseUrl}/register`,
      payload,
      this.requestOptions('none')
    );
  }

  verifyEmail(payload: VerifyEmailRequest): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(
      `${this.baseUrl}/verify-email`,
      payload,
      this.requestOptions('none')
    );
  }

  resendCode(payload: ResendCodeRequest): Observable<VerificationCodeResponse> {
    return this.http.post<VerificationCodeResponse>(
      `${this.baseUrl}/resend-code`,
      payload,
      this.requestOptions('none')
    );
  }

  login(payload: LoginRequest): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(
      `${this.baseUrl}/login`,
      payload,
      this.requestOptions('none')
    );
  }

  refresh(): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(
      `${this.baseUrl}/refresh`,
      null,
      this.requestOptions('none')
    );
  }

  getCurrentUser(accessToken: string): Observable<CurrentUserResponse> {
    return this.http.get<CurrentUserResponse>(
      `${this.baseUrl}/me`,
      this.requestOptions('session', accessToken)
    );
  }

  logout(accessToken: string | null): Observable<void> {
    return this.http.post<void>(
      `${this.baseUrl}/logout`,
      null,
      this.requestOptions('session', accessToken)
    );
  }

  private requestOptions(
    authMode: AuthMode,
    accessToken: string | null = null
  ): {
    context: HttpContext;
    timeout: number;
    headers: HttpHeaders;
  } {
    let headers = new HttpHeaders();

    if (accessToken !== null) {
      headers = headers.set('Authorization', `Bearer ${accessToken}`);
    }

    return {
      context: new HttpContext().set(AUTH_MODE, authMode),
      timeout: this.requestTimeout,
      headers,
    };
  }
}
