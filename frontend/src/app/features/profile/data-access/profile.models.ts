/** One reported learning language with free-text proficiency and goal. */
export interface LearningLanguage {
  language: string;
  proficiency: string;
  goal: string;
}

/** Full current-account snapshot returned by both the profile GET and PATCH. */
export interface ProfileResponse {
  /** Profile key equal to the owning account ID. */
  id: string;
  first_name: string;
  last_name: string;
  degree_program: string | null;
  degree_level: string | null;
  semester: number | null;
  bio: string | null;
  native_language: string | null;
  learning_languages: LearningLanguage[] | null;
  academic_goals: string | null;
  created_at: string;
  updated_at: string;
  /**
   * Server-computed completeness. The backend checks both names, academic
   * program and level, semester and native language. Biography, learning
   * languages and academic goals are optional for this decision.
   */
  is_complete: boolean;
}

/**
 * Partial PATCH body. Omitted fields keep their stored values. Explicit null
 * requests clearing a nullable field subject to backend validation. Completed
 * non-admin profiles cannot clear the academic fields or native language that
 * contribute to completeness. Names require nonblank strings when supplied.
 */
export interface ProfileUpdate {
  first_name?: string;
  last_name?: string;
  degree_program?: string | null;
  degree_level?: string | null;
  semester?: number | null;
  bio?: string | null;
  native_language?: string | null;
  /** A supplied list replaces all entries. An empty list stores no entries and null clears it. */
  learning_languages?: LearningLanguage[] | null;
  academic_goals?: string | null;
}
