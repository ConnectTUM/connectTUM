import { HttpContextToken } from '@angular/common/http';

export type AuthMode = 'none' | 'session' | 'required';

export const AUTH_MODE = new HttpContextToken<AuthMode>(
  () => 'required'
);
