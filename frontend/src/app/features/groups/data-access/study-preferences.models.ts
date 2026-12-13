export const STUDY_OBJECTIVES = [
  'exam_preparation',
  'lecture_review',
  'exercise_solving',
  'assignment_collaboration',
  'project_collaboration',
  'conceptual_understanding',
] as const;
export type StudyObjective = (typeof STUDY_OBJECTIVES)[number];

export const ACADEMIC_AMBITIONS = ['pass_oriented', 'balanced', 'high_achievement'] as const;
export type AcademicAmbition = (typeof ACADEMIC_AMBITIONS)[number];

export const COLLABORATION_PREFERENCES = [
  'peer_collaboration',
  'seeking_support',
  'offering_support',
] as const;
export type CollaborationPreference = (typeof COLLABORATION_PREFERENCES)[number];

export const MEETING_FORMATS = ['in_person', 'online', 'hybrid'] as const;
export type MeetingFormat = (typeof MEETING_FORMATS)[number];

export interface StudyPreferences {
  study_objectives: StudyObjective[];
  academic_ambition: AcademicAmbition;
  collaboration_preference: CollaborationPreference;
}

export interface MatchingLimits {
  min_capacity: number;
  max_capacity: number;
  min_session_duration: number;
  max_session_duration: number;
}
