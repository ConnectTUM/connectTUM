import { CurrentUserResponse } from './auth.models';

export type AuthState =
  | { status: 'initializing' }
  | { status: 'authenticated'; user: CurrentUserResponse }
  | { status: 'unauthenticated' }
  | { status: 'unavailable' };

export interface AccessToken {
  value: string;
  expiresAt: number;
  refreshAt: number;
}
