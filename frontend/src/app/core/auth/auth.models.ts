export type UserRole = 'student' | 'admin';

export type UserStatus = 'active' | 'suspended' | 'banned';

export interface RegisterRequest {
  email: string;
  first_name: string;
  last_name: string;
  password: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface VerifyEmailRequest {
  email: string;
  code: string;
}

export interface ResendCodeRequest {
  email: string;
}

export interface VerificationCodeResponse {
  detail: string;
  expires_in_seconds: number;
}

export interface AuthResponse {
  access_token: string;
  expires_in: number;
  token_type: string;
}

export interface CurrentUserResponse {
  id: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  suspended_until: string | null;
}
