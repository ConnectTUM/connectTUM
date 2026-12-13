import { ProfileResponse } from './profile.models';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNullableString(value: unknown): boolean {
  return value === null || typeof value === 'string';
}

function isTimestamp(value: unknown): boolean {
  return isNonEmptyString(value) && Number.isFinite(Date.parse(value));
}

function isLearningLanguage(value: unknown): boolean {
  return isRecord(value) &&
    isNonEmptyString(value['language']) &&
    isNonEmptyString(value['proficiency']) &&
    isNonEmptyString(value['goal']);
}

export function isProfileResponse(value: unknown): value is ProfileResponse {
  if (!isRecord(value)) return false;

  const semester = value['semester'];
  const languages = value['learning_languages'];

  return (
    isNonEmptyString(value['id']) &&
    isNonEmptyString(value['first_name']) &&
    isNonEmptyString(value['last_name']) &&
    isNullableString(value['degree_program']) &&
    isNullableString(value['degree_level']) &&
    (semester === null || (
      typeof semester === 'number' &&
      Number.isInteger(semester) && semester >= 1 && semester <= 20
    )) &&
    isNullableString(value['native_language']) &&
    isNullableString(value['bio']) &&
    isNullableString(value['academic_goals']) &&
    (languages === null || (
      Array.isArray(languages) && Array.from(languages).every(isLearningLanguage)
    )) &&
    isTimestamp(value['created_at']) &&
    isTimestamp(value['updated_at']) &&
    typeof value['is_complete'] === 'boolean'
  );
}
