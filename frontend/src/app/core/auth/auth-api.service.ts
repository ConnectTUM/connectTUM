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

/**
 * HTTP transport for the origin-relative authentication routes under
 * `/api/v1/auth`. Each subscription sends its own request. Session sharing,
 * and retry policy live in AuthService. HttpClient body types here are
 * compile-time contracts. AuthService validates session and identity payloads.
 *
 * Verification, login, and refresh return an access credential in JSON and
 * set or replace the browser-managed HttpOnly refresh cookie. These routes
 * and logout require a trusted Origin. The host-only cookie is scoped to
 * `/api/v1/auth` and uses SameSite=Strict with a configurable Secure flag.
 * See `backend/app/api/routes/auth.py` and `backend/app/core/cookies.py`.
 */
@Injectable({
  providedIn: 'root',
})
export class AuthApiService {
  private readonly http = inject(HttpClient);

  private readonly baseUrl = `${API_BASE_URL}/auth`;
  /** Per HTTP request, excluding time spent waiting for a lock or making later calls. */
  private readonly requestTimeout = 15_000;

  /** Start signup. The generic HTTP 202 acknowledgement may cover a no-op. */
  register(payload: RegisterRequest): Observable<VerificationCodeResponse> {
    return this.http.post<VerificationCodeResponse>(
      `${this.baseUrl}/register`,
      payload,
      this.requestOptions('none')
    );
  }

  /** Exchange the submitted code for credentials after backend account creation. */
  verifyEmail(payload: VerifyEmailRequest): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(
      `${this.baseUrl}/verify-email`,
      payload,
      this.requestOptions('none')
    );
  }

  /**
   * Request a new signup code. The same HTTP 202 response also covers a
   * missing pending registration.
   */
  resendCode(payload: ResendCodeRequest): Observable<VerificationCodeResponse> {
    return this.http.post<VerificationCodeResponse>(
      `${this.baseUrl}/resend-code`,
      payload,
      this.requestOptions('none')
    );
  }

  /** Send the submitted password unchanged for authentication and local account checks. */
  login(payload: LoginRequest): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(
      `${this.baseUrl}/login`,
      payload,
      this.requestOptions('none')
    );
  }

  /** Request renewal using the browser's refresh cookie as the sole credential. */
  refresh(): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(
      `${this.baseUrl}/refresh`,
      null,
      this.requestOptions('none')
    );
  }

  /**
   * Resolve the identity and role for this exact bearer, including a
   * candidate awaiting publication.
   */
  getCurrentUser(accessToken: string): Observable<CurrentUserResponse> {
    return this.http.get<CurrentUserResponse>(
      `${this.baseUrl}/me`,
      this.requestOptions('session', accessToken)
    );
  }

  /**
   * Request cookie deletion and optionally send a captured bearer for upstream
   * sign-out. HTTP 204 also covers a missing or rejected bearer, and some
   * HTTP error responses include cookie deletion.
   */
  logout(accessToken: string | null): Observable<void> {
    return this.http.post<void>(
      `${this.baseUrl}/logout`,
      null,
      this.requestOptions('session', accessToken)
    );
  }

  /**
   * Use a fresh interceptor context per call. Both `none` and `session`
   * bypass automatic bearer acquisition and replay. Session calls supply
   * their own header when a token is available. The relative URL leaves
   * cookie transmission to the browser's same-origin HTTP defaults.
   */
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
