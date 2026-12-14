/** Client-side codes for profile response validation, ownership and request gating. */
export type ProfileErrorCode =
  | 'INVALID_PROFILE_RESPONSE'
  | 'PROFILE_OWNER_MISMATCH'
  | 'PROFILE_SESSION_SUPERSEDED'
  | 'PROFILE_NOT_READY'
  | 'PROFILE_UPDATE_IN_PROGRESS'
  | 'PROFILE_RETRY_COOLDOWN_ACTIVE'
  | 'PROFILE_OFFLINE';

/**
 * Carries a stable code through the observable error channel. API HTTP errors
 * and authentication failures can also propagate in their original types.
 */
export class ProfileError extends Error {
  constructor(public readonly code: ProfileErrorCode) {
    super(code);
    this.name = 'ProfileError';
  }
}
