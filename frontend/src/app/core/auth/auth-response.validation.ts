import {
  AuthResponse,
  CurrentUserResponse,
} from './auth.models';

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isAuthResponse(value: unknown): value is AuthResponse {
  if (!isRecord(value)) {
    return false;
  }

  const accessToken = value['access_token'];
  const expiresIn = value['expires_in'];
  const tokenType = value['token_type'];

  return (
    isNonEmptyString(accessToken) &&
    !/\s/.test(accessToken) &&
    typeof expiresIn === 'number' &&
    Number.isSafeInteger(expiresIn) &&
    expiresIn > 0 &&
    typeof tokenType === 'string' &&
    tokenType.toLowerCase() === 'bearer'
  );
}

export function isCurrentUserResponse(
  value: unknown
): value is CurrentUserResponse {
  if (!isRecord(value)) {
    return false;
  }

  const id = value['id'];
  const email = value['email'];
  const role = value['role'];
  const status = value['status'];
  const suspendedUntil = value['suspended_until'];

  return (
    isNonEmptyString(id) &&
    isNonEmptyString(email) &&
    (role === 'student' || role === 'admin') &&
    (
      status === 'active' ||
      status === 'suspended' ||
      status === 'banned'
    ) &&
    (
      suspendedUntil === null ||
      (
        isNonEmptyString(suspendedUntil) &&
        Number.isFinite(Date.parse(suspendedUntil))
      )
    )
  );
}
