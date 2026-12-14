/** Wire codes for study activities shared by discovery, creation and matching. */
export const STUDY_OBJECTIVES = [
  'exam_preparation',
  'lecture_review',
  'exercise_solving',
  'assignment_collaboration',
  'project_collaboration',
  'conceptual_understanding',
] as const;
/** A selectable study activity. Multiple objectives can be supplied together. */
export type StudyObjective = (typeof STUDY_OBJECTIVES)[number];

/** Wire codes for academic effort and achievement preferences. */
export const ACADEMIC_AMBITIONS = ['pass_oriented', 'balanced', 'high_achievement'] as const;
/** A single academic ambition choice. */
export type AcademicAmbition = (typeof ACADEMIC_AMBITIONS)[number];

/** Wire codes for peer collaboration, seeking support and offering support. */
export const COLLABORATION_PREFERENCES = [
  'peer_collaboration',
  'seeking_support',
  'offering_support',
] as const;
/** A single preferred collaboration role. */
export type CollaborationPreference = (typeof COLLABORATION_PREFERENCES)[number];

/** Meeting format options shared between discovery, creation and matching. */
export const MEETING_FORMATS = ['in_person', 'online', 'hybrid'] as const;
/** A format selection. Creation uses it to determine whether campus is required. */
export type MeetingFormat = (typeof MEETING_FORMATS)[number];

/** Required study preferences for group creation and partner requests. The server requires unique objectives. */
export interface StudyPreferences {
  study_objectives: StudyObjective[];
  academic_ambition: AcademicAmbition;
  collaboration_preference: CollaborationPreference;
}

/** Acceptable capacity in total members and session duration in minutes for a partner request. */
export interface MatchingLimits {
  min_capacity: number;
  max_capacity: number;
  min_session_duration: number;
  max_session_duration: number;
}
