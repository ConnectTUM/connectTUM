import { CurrentUserResponse } from './auth.models';

/**
 * Local session view exposed to callers.
 *
 * - `initializing` covers startup or a restoration attempt in progress.
 * - `authenticated` carries a validated account accepted for the current
 *   session. Token acquisition also checks the token's wall-clock deadline.
 * - `unauthenticated` is the anonymous view after a local clear, including
 *   definitive rejection or sign-out with cleanup still pending.
 * - `unavailable` means the client has no usable session and may reconcile
 *   it later. The refresh cookie and upstream session may still exist.
 */
export type AuthState =
  | { status: 'initializing' }
  | { status: 'authenticated'; user: CurrentUserResponse }
  | { status: 'unauthenticated' }
  | { status: 'unavailable' };

/** Opaque bearer and its wall-clock deadlines, held only in AuthService memory. */
export interface AccessToken {
  value: string;
  /** Local expiry in epoch milliseconds, derived from the request start. */
  expiresAt: number;
  /** Preferred renewal point in epoch milliseconds, before expiry. */
  refreshAt: number;
}
