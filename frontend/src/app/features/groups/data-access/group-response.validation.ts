import { GroupMemberResponse, GroupResponse } from './group.models';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Check the hyphenated UUID representation. */
function isUuid(value: unknown): boolean {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

/** Accept a timestamp string that JavaScript can parse without converting the payload. */
function isTimestamp(value: unknown): boolean {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isNullableString(value: unknown): boolean {
  return value === null || typeof value === 'string';
}

function isInteger(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

/** Check response-time syntax with seconds and optional fractions or offset. Request forms use local HH:mm. */
function isNullableTime(value: unknown): boolean {
  return value === null || (typeof value === 'string' &&
    /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/.test(value));
}

/**
 * Check the common response shape for study and language listings. Require
 * nullable fields to be present and check identifiers, safe integer counts,
 * membership and schedule fields. Preference strings are accepted as supplied.
 * The guard checks fields individually and leaves cross-field business rules
 * such as type-specific requirements, schedule order and occupancy to the server.
 */
export function isGroupResponse(value: unknown): value is GroupResponse {
  if (!isRecord(value)) return false;

  const objectives = value['study_objectives'];
  return (objectives === null || (Array.isArray(objectives) &&
    Array.from(objectives).every((objective: unknown) => typeof objective === 'string'))) &&
    isUuid(value['id']) &&
    (value['type'] === 'study' || value['type'] === 'language') &&
    isInteger(value['max_members'], 2) &&
    isInteger(value['member_count'], 0) &&
    typeof value['is_member'] === 'boolean' &&
    ['description', 'course_code', 'course_name', 'academic_ambition', 'collaboration_preference', 'meeting_format', 'campus', 'language',
      'offered_level', 'desired_level'].every((key) => isNullableString(value[key])) &&
    (value['weekday'] === null || isInteger(value['weekday'], 1, 7)) &&
    isNullableTime(value['start_time']) && isNullableTime(value['end_time']) &&
    (value['created_by'] === null || isUuid(value['created_by'])) &&
    isTimestamp(value['created_at']) && isTimestamp(value['updated_at']);
}

/** Validate membership identifiers and the join timestamp in member lists and join responses. */
export function isGroupMemberResponse(value: unknown): value is GroupMemberResponse {
  return isRecord(value) && isUuid(value['id']) && isUuid(value['group_id']) &&
    isUuid(value['user_id']) && isTimestamp(value['joined_at']);
}

/** Accept an empty list and reject the entire response if any entry is invalid or absent. */
export function isGroupResponseList(value: unknown): value is GroupResponse[] {
  return Array.isArray(value) && Array.from(value).every(isGroupResponse);
}

/** Apply the membership guard to every entry, including any sparse array positions. */
export function isGroupMemberResponseList(value: unknown): value is GroupMemberResponse[] {
  return Array.isArray(value) && Array.from(value).every(isGroupMemberResponse);
}
