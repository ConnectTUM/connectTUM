import type {
  AcademicAmbition,
  CollaborationPreference,
  MeetingFormat,
  StudyObjective,
  StudyPreferences,
} from './study-preferences.models';

/** Optional catalog filters. The backend matches any requested objective and applies supplied scalar filters by equality. */
export interface StudyPreferenceFilters {
  study_objectives?: StudyObjective[];
  academic_ambition?: AcademicAmbition;
  collaboration_preference?: CollaborationPreference;
  meeting_format?: MeetingFormat;
  campus?: string;
}

/** API listing discriminator. Direct creation and catalog discovery currently support study groups. */
export type GroupType = 'study' | 'language';

/** Weekly local schedule with Monday = 1 and Sunday = 7. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/**
 * Wire query for one guided search. Requires a nonempty course and objective
 * list, a weekday and an ordered local time window that contains the meeting.
 */
export interface StudyGroupSearch extends StudyPreferenceFilters {
  course: string;
  study_objectives: StudyObjective[];
  weekday: Weekday;
  available_from: string;
  available_until: string;
}

/**
 * Optional study catalog filters and offset pagination. Both time boundaries
 * travel together and may be supplied independently of the weekday. The
 * server defaults to offset zero and a limit of 20, with a maximum limit of 100.
 */
export type GroupBrowse = Partial<Omit<StudyGroupSearch, 'available_from' | 'available_until'>> & {
  type?: 'study';
  limit?: number;
  offset?: number;
} & (
  | { available_from: string; available_until: string }
  | { available_from?: never; available_until?: never }
);

/**
 * Direct creation body for one study group with required preferences and an
 * ordered local weekly meeting. Capacity counts all seats, including the
 * creator. Physical formats require a campus, and online allows omitted or
 * null campus. The API validates the input before creating the listing.
 */
export type StudyGroupCreate = StudyPreferences & {
  type: 'study';
  course_name: string;
  course_code?: string | null;
  weekday: Weekday;
  start_time: string;
  end_time: string;
  max_members: number;
  description?: string | null;
} & (
  | { meeting_format: 'online'; campus?: null }
  | { meeting_format: 'in_person' | 'hybrid'; campus: string }
);

/**
 * Shared response shape for study and language listings. Type-specific fields
 * can be null and are still expected as keys. Preference labels are response
 * strings, while request models use the known option codes. The member
 * count is a snapshot, and the membership flag is specific to the caller.
 */
export interface GroupResponse {
  id: string;
  type: GroupType;
  description: string | null;
  max_members: number;
  member_count: number;
  /** Whether the authenticated caller has a membership row for this group. */
  is_member: boolean;
  course_code: string | null;
  course_name: string | null;
  study_objectives: string[] | null;
  academic_ambition: string | null;
  collaboration_preference: string | null;
  meeting_format: string | null;
  campus: string | null;
  /** Nullable weekly schedule. The response guard accepts weekdays 1 through 7 when present. */
  weekday: number | null;
  start_time: string | null;
  end_time: string | null;
  /** Optional creator attribution, independent of membership. Groups formed by matching have no designated creator. */
  created_by: string | null;
  language: string | null;
  offered_level: string | null;
  desired_level: string | null;
  created_at: string;
  updated_at: string;
}

/** Persisted membership returned by join or member listing, with UUIDs and the join timestamp. */
export interface GroupMemberResponse {
  id: string;
  group_id: string;
  user_id: string;
  joined_at: string;
}
