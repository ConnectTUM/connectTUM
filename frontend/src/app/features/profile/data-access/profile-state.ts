import { ProfileResponse } from './profile.models';

export type ProfileState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; profile: ProfileResponse }
  | { status: 'unavailable' }
  | { status: 'missing' };

export interface ProfileOwner {
  userId: string;
  generation: number;
}

export interface OwnedProfileState {
  owner: ProfileOwner;
  state: ProfileState;
  updating: boolean;
}

export function isSameProfileOwner(
  first: ProfileOwner | null,
  second: ProfileOwner | null
): boolean {
  return first !== null && second !== null &&
    first.userId === second.userId &&
    first.generation === second.generation;
}
