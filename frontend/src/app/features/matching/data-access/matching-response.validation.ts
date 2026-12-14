import { ACADEMIC_AMBITIONS, COLLABORATION_PREFERENCES, MEETING_FORMATS, STUDY_OBJECTIVES } from '../../groups/data-access/study-preferences.models';
import { MATCHING_STATUSES, PARTICIPANT_DECISIONS, PROPOSAL_STATUSES, MatchingRequestUpsert, MatchingStateResponse, MatchProposalResponse } from './matching.models';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function oneOf(value: unknown, options: readonly string[]): boolean {
  return typeof value === 'string' && options.includes(value);
}
/** Check list entries before testing wire-value uniqueness. Array.from also visits sparse positions. */
function uniqueList(value: unknown, check: (item: unknown) => boolean, min = 1): value is unknown[] {
  return Array.isArray(value) && value.length >= min && Array.from(value).every(check) && new Set(value).size === value.length;
}
function text(value: unknown, max: number): boolean {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}
function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}
/** Check textual UUID shape without asserting a version or resource identity. */
function uuid(value: unknown): boolean {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}
/** Require a parseable timestamp with an explicit UTC or numeric offset suffix. */
function timestamp(value: unknown): value is string {
  return typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
}
/** Convert a local clock value to seconds for ordering and equality, including optional fractional seconds. */
function time(value: unknown): number {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?$/.test(value)) return NaN;
  const [hours, minutes, seconds = '0'] = value.split(':');
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}
function preferences(value: Record<string, unknown>): boolean {
  return uniqueList(value['study_objectives'], (item) => oneOf(item, STUDY_OBJECTIVES)) &&
    oneOf(value['academic_ambition'], ACADEMIC_AMBITIONS) && oneOf(value['collaboration_preference'], COLLABORATION_PREFERENCES);
}
/**
 * Check the fields the client needs for saved preferences and form submission.
 * Require known option codes, unique selections and ordered safe-integer
 * ranges. Capacity starts at two members and duration spans 1–1440 minutes.
 * Require campuses exactly when a physical meeting format is present.
 *
 * This guard accepts extra keys and compares campus entries as supplied.
 * The backend additionally forbids extra input keys, canonicalizes campuses,
 * rejects reserved and duplicate normalized locations, caps capacity at the
 * database integer limit and evaluates compatibility across requests.
 */
export function isMatchingRequestUpsert(value: unknown): value is MatchingRequestUpsert {
  if (!record(value) || !preferences(value) || !text(value['course'], 150)) return false;
  const min = value['min_capacity'], max = value['max_capacity'];
  const minDuration = value['min_session_duration'], maxDuration = value['max_session_duration'];
  if (!integer(min, 2) || !integer(max, min) || !integer(minDuration, 1, 1440) || !integer(maxDuration, minDuration, 1440)) return false;
  const formats = value['meeting_formats'], campuses = value['campuses'], slots = value['availability'];
  if (!uniqueList(formats, (item) => oneOf(item, MEETING_FORMATS)) || !uniqueList(campuses, (item) => text(item, 50), 0)) return false;
  if (formats.some((format) => format !== 'online') !== (campuses.length > 0)) return false;
  if (!Array.isArray(slots) || slots.length < 1 || slots.length > 28) return false;
  // Compare parsed same-day bounds so equivalent minute and second strings
  // count as duplicates. Distinct overlapping windows are valid alternatives.
  const keys = new Set<string>();
  for (const slot of slots as unknown[]) {
    if (!record(slot) || !integer(slot['weekday'], 1, 7)) return false;
    const start = time(slot['available_from']), end = time(slot['available_until']);
    if (!(start < end)) return false;
    const key = `${slot['weekday']}:${start}:${end}`;
    if (keys.has(key)) return false;
    keys.add(key);
  }
  return true;
}
/**
 * Check each state field, accepting explicit nulls where the wire type allows
 * them. Each field is checked independently of status, so the guard can accept
 * inconsistent status and field combinations as well as a server view of a
 * pending request whose active proposal ID could not be resolved.
 */
export function isMatchingStateResponse(value: unknown): value is MatchingStateResponse {
  return record(value) && oneOf(value['status'], MATCHING_STATUSES) &&
    (value['request_id'] === null || uuid(value['request_id'])) &&
    (value['preferences'] === null || isMatchingRequestUpsert(value['preferences'])) &&
    (value['proposal_id'] === null || uuid(value['proposal_id'])) &&
    (value['updated_at'] === null || timestamp(value['updated_at']));
}
/**
 * Check the nested study group specification, including its selected weekly
 * schedule and format-dependent campus. Optional code and description may
 * be missing or null. Unknown properties are tolerated.
 */
function group(value: unknown): boolean {
  if (!record(value) || value['type'] !== 'study' || !preferences(value) || !text(value['course_name'], 150) ||
    !integer(value['weekday'], 1, 7) || !integer(value['max_members'], 2) ||
    !(time(value['start_time']) < time(value['end_time'])) || !oneOf(value['meeting_format'], MEETING_FORMATS)) return false;
  const campus = value['campus'], code = value['course_code'], description = value['description'];
  return (value['meeting_format'] === 'online' ? campus === null || campus === undefined : text(campus, 50)) &&
    (code === null || code === undefined || (typeof code === 'string' && code.length <= 50)) &&
    (description === null || description === undefined || typeof description === 'string');
}
/**
 * Check supported status and decision codes, group shape, identifier shapes
 * and deadline ordering. The guard accepts extra fields and checks decisions
 * and the nullable group ID independently of proposal status. The state
 * service checks the response ID against the requested proposal. The backend
 * enforces participation, current expiry and transactional group formation.
 */
export function isMatchProposalResponse(value: unknown): value is MatchProposalResponse {
  return record(value) && uuid(value['id']) && oneOf(value['status'], PROPOSAL_STATUSES) && group(value['group']) &&
    typeof value['partner_display_name'] === 'string' && oneOf(value['my_decision'], PARTICIPANT_DECISIONS) &&
    oneOf(value['partner_decision'], PARTICIPANT_DECISIONS) && timestamp(value['created_at']) && timestamp(value['expires_at']) &&
    Date.parse(value['expires_at']) > Date.parse(value['created_at']) && (value['group_id'] === null || uuid(value['group_id']));
}
