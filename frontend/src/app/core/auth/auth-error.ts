export type AuthErrorCode =
  | 'INVALID_AUTH_RESPONSE'
  | 'INVALID_CURRENT_USER_RESPONSE'
  | 'ACCESS_TOKEN_EXPIRED'
  | 'ACCOUNT_NOT_ACTIVE'
  | 'AUTH_OPERATION_IN_PROGRESS'
  | 'ALREADY_AUTHENTICATED'
  | 'AUTHENTICATION_REQUIRED'
  | 'SESSION_UNAVAILABLE'
  | 'REFRESH_COOLDOWN_ACTIVE'
  | 'REFRESH_BLOCKED'
  | 'SESSION_SUPERSEDED';

export class AuthError extends Error {
  constructor(public readonly code: AuthErrorCode) {
    super(code);

    this.name = 'AuthError';
  }
}
