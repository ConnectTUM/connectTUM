/** Application role returned for a local account resolved by the backend. */
export type UserRole = 'student' | 'admin';

/** Account status vocabulary shared with the backend auth schema. */
export type UserStatus = 'active' | 'suspended' | 'banned';

/** Signup body. The backend validates the TUM address, names, and password. */
export interface RegisterRequest {
  email: string;
  first_name: string;
  last_name: string;
  password: string;
}

/** Password sign-in body. The transport forwards the submitted password verbatim. */
export interface LoginRequest {
  email: string;
  password: string;
}

/** Pending signup address and six-digit code represented as text to preserve leading zeroes. */
export interface VerifyEmailRequest {
  email: string;
  code: string;
}

/** Address used by the backend to find the pending registration. */
export interface ResendCodeRequest {
  email: string;
}

/** Generic register or resend acknowledgement. Email delivery is unconfirmed. */
export interface VerificationCodeResponse {
  detail: string;
  /** Advertised verification window, which can differ from an existing signup's time remaining. */
  expires_in_seconds: number;
}

/** Access credentials in the verification, login, or refresh response body. */
export interface AuthResponse {
  access_token: string;
  /** Provider-reported lifetime in seconds. */
  expires_in: number;
  token_type: string;
}

/**
 * Account summary resolved from the bearer sent to `GET /auth/me`.
 * The current route reports effective active status and a null suspension
 * deadline after checking access, including for a suspension that has elapsed.
 */
export interface CurrentUserResponse {
  id: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  suspended_until: string | null;
}
