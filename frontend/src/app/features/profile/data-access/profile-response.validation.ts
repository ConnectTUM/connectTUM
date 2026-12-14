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

/** Accepts strings that JavaScript can parse as dates. */
function isTimestamp(value: unknown): boolean {
  return isNonEmptyString(value) && Number.isFinite(Date.parse(value));
}

/** Checks the required text in an entry while permitting extra response fields. */
function isLearningLanguage(value: unknown): boolean {
  return isRecord(value) &&
    isNonEmptyString(value['language']) &&
    isNonEmptyString(value['proficiency']) &&
    isNonEmptyString(value['goal']);
}

/**
 * Checks the wire shape before an HTTP result can enter shared profile state.
 * Requires nonblank identity and names, present nullable fields, an integer
 * semester from 1 through 20 when non-null, parseable timestamps and a boolean
 * completeness flag. A nullable learning-language list may also be empty.
 *
 * This is a structural check. It accepts extra fields and leaves account ID
 * equality to ProfileService and completeness to the server. Values pass
 * through unchanged. Backend PATCH validation applies its own constraints.
 */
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
