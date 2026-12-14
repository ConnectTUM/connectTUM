import { HttpContextToken } from '@angular/common/http';

/**
 * Credential contract for requests under the versioned API prefix.
 *
 * - `none` is for calls that bypass automatic bearer authorization, such as
 *   login or refresh. Browser-managed cookies follow the normal HTTP rules.
 * - `session` is for session calls that own their credentials, such as current
 *   user and logout. The caller supplies a bearer token when available.
 * - `required` requests automatic bearer authorization for a protected API call.
 */
export type AuthMode = 'none' | 'session' | 'required';

/**
 * Key for reading authentication metadata from Angular's HttpContext. The
 * default is `required` when a caller supplies no override. Clients set an
 * override on the request context, and normal request clones retain that
 * context. Angular keeps this metadata in the client.
 */
export const AUTH_MODE = new HttpContextToken<AuthMode>(
  () => 'required'
);
