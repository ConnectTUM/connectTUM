import type {
  AcademicAmbition,
  CollaborationPreference,
  MeetingFormat,
  StudyObjective,
  StudyPreferences,
} from './study-preferences.models';

export interface StudyPreferenceFilters {
  study_objectives?: StudyObjective[];
  academic_ambition?: AcademicAmbition;
  collaboration_preference?: CollaborationPreference;
  meeting_format?: MeetingFormat;
  campus?: string;
}

export type GroupType = 'study' | 'language';
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface StudyGroupSearch extends StudyPreferenceFilters {
  course: string;
  study_objectives: StudyObjective[];
  weekday: Weekday;
  available_from: string;
  available_until: string;
}

export type GroupBrowse = Partial<Omit<StudyGroupSearch, 'available_from' | 'available_until'>> & {
  type?: 'study';
  limit?: number;
  offset?: number;
} & (
  | { available_from: string; available_until: string }
  | { available_from?: never; available_until?: never }
);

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

export interface GroupResponse {
  id: string;
  type: GroupType;
  description: string | null;
  max_members: number;
  member_count: number;
  is_member: boolean;
  course_code: string | null;
  course_name: string | null;
  study_objectives: string[] | null;
  academic_ambition: string | null;
  collaboration_preference: string | null;
  meeting_format: string | null;
  campus: string | null;
  weekday: number | null;
  start_time: string | null;
  end_time: string | null;
  created_by: string | null;
  language: string | null;
  offered_level: string | null;
  desired_level: string | null;
  created_at: string;
  updated_at: string;
}

export interface GroupMemberResponse {
  id: string;
  group_id: string;
  user_id: string;
  joined_at: string;
}
