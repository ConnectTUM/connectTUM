export interface LearningLanguage {
  language: string;
  proficiency: string;
  goal: string;
}

export interface ProfileResponse {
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
  is_complete: boolean;
}

export interface ProfileUpdate {
  first_name?: string;
  last_name?: string;
  degree_program?: string | null;
  degree_level?: string | null;
  semester?: number | null;
  bio?: string | null;
  native_language?: string | null;
  learning_languages?: LearningLanguage[] | null;
  academic_goals?: string | null;
}
