export type GroupType = 'study' | 'language';
export type AcademicGoal = 'pass' | 'good_grades' | 'get_help' | 'study_and_socialize';
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface StudyGroupSearch {
  course: string;
  academic_goal: AcademicGoal;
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

export interface StudyGroupCreate {
  type: 'study';
  course_name: string;
  course_code?: string | null;
  academic_goal: AcademicGoal;
  weekday: Weekday;
  start_time: string;
  end_time: string;
  max_members: number;
  description?: string | null;
}

export interface GroupResponse {
  id: string;
  type: GroupType;
  description: string | null;
  max_members: number;
  member_count: number;
  is_member: boolean;
  course_code: string | null;
  course_name: string | null;
  academic_goal: string | null;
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
