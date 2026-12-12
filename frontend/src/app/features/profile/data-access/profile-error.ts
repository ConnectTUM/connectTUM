export type ProfileErrorCode =
  | 'INVALID_PROFILE_RESPONSE'
  | 'PROFILE_OWNER_MISMATCH'
  | 'PROFILE_SESSION_SUPERSEDED'
  | 'PROFILE_NOT_READY'
  | 'PROFILE_UPDATE_IN_PROGRESS'
  | 'PROFILE_RETRY_COOLDOWN_ACTIVE'
  | 'PROFILE_OFFLINE';

export class ProfileError extends Error {
  constructor(public readonly code: ProfileErrorCode) {
    super(code);
    this.name = 'ProfileError';
  }
}
