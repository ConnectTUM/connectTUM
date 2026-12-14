import { ProfileResponse } from './profile.models';

/**
 * Profile read state exposed for the current authenticated owner.
 * `idle` means there is no accessible owner snapshot or load. `loading`
 * covers a GET in progress, while `ready` carries a validated server
 * response that may be incomplete. `missing` records HTTP 404.
 * `unavailable` means no usable profile snapshot can be confirmed,
 * including after a PATCH whose persistence outcome is uncertain.
 */
export type ProfileState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; profile: ProfileResponse }
  | { status: 'unavailable' }
  | { status: 'missing' };

/** Local session generation and user ID together identify a profile owner. */
export interface ProfileOwner {
  userId: string;
  generation: number;
}

/** Internal state tagged with the owner allowed to read or replace it. */
export interface OwnedProfileState {
  owner: ProfileOwner;
  state: ProfileState;
  /** A PATCH is in flight while the last confirmed profile remains ready. */
  updating: boolean;
}

/**
 * Requires two present owners with the same account and generation. Signing
 * in again as the same user does not grant old work the new session's ownership.
 */
export function isSameProfileOwner(
  first: ProfileOwner | null,
  second: ProfileOwner | null
): boolean {
  return first !== null && second !== null &&
    first.userId === second.userId &&
    first.generation === second.generation;
}
