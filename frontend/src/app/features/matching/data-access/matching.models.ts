import type { StudyGroupCreate, Weekday } from '../../groups/data-access/group.models';
import type { MatchingLimits, MeetingFormat, StudyPreferences } from '../../groups/data-access/study-preferences.models';

/** Request status codes shared by the API types and the response guard. */
export const MATCHING_STATUSES = ['inactive', 'searching', 'proposal_pending', 'suspended', 'completed'] as const;
/** Proposal status codes. Only `pending` represents an open proposal. */
export const PROPOSAL_STATUSES = ['pending', 'completed', 'declined', 'expired', 'cancelled'] as const;
/** Decision codes recorded separately for each participant. */
export const PARTICIPANT_DECISIONS = ['pending', 'accepted', 'declined'] as const;

/**
 * An `inactive` request is absent or stopped. A `searching` request can be
 * considered for a partner. A `proposal_pending` request awaits a proposal
 * outcome. The backend can mark it `suspended` after expiry without acceptance
 * or `completed` after mutual acceptance forms a group.
 */
export type MatchingStatus = (typeof MATCHING_STATUSES)[number];
/**
 * A proposal starts `pending` and closes as `completed` after group formation,
 * `declined` on rejection, `expired` at its deadline or `cancelled` when
 * withdrawn by a stop, a preference change or incomplete participation.
 */
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
/** A participant may still have a `pending` decision after the proposal closes. */
export type ParticipantDecision = (typeof PARTICIPANT_DECISIONS)[number];

/**
 * One alternative weekly window on a single day, Monday = 1 through Sunday = 7.
 * The bounds are local clock times without offsets and the start precedes the end.
 */
export interface MatchingAvailabilitySlot {
  weekday: Weekday;
  available_from: string;
  available_until: string;
}

/**
 * Full preference submission for the caller's search, also returned as saved
 * preferences. Capacity is measured in total group members and duration in
 * minutes. The backend owns request identity, lifecycle and candidate selection.
 */
export interface MatchingRequestUpsert extends StudyPreferences, MatchingLimits {
  /** Display text from which the backend derives the comparison key. */
  course: string;
  /** Alternative windows from which the backend can select a compatible meeting. */
  availability: MatchingAvailabilitySlot[];
  meeting_formats: MeetingFormat[];
  /** Required when any in-person or hybrid format is selected. Empty for online only. */
  campuses: string[];
}

/**
 * Server snapshot of the caller's request. With no saved request, the status
 * is `inactive` and the remaining fields are null. A stopped request retains
 * its ID, preferences and last update instant.
 */
export interface MatchingStateResponse {
  status: MatchingStatus;
  request_id: string | null;
  preferences: MatchingRequestUpsert | null;
  /** Active proposal for a pending request, when participation can be resolved. */
  proposal_id: string | null;
  /** Offset-bearing update timestamp of a saved request. */
  updated_at: string | null;
}

/** Participant-relative view returned by proposal reads and decision endpoints. */
export interface MatchProposalResponse {
  id: string;
  status: ProposalStatus;
  /** Concrete study group specification selected by the backend, including its weekly schedule. */
  group: StudyGroupCreate;
  /** Partner label assembled by the server, with a fallback if profile names are unavailable. */
  partner_display_name: string;
  my_decision: ParticipantDecision;
  partner_decision: ParticipantDecision;
  /** Offset-bearing creation instant. The expiry instant follows it. */
  created_at: string;
  expires_at: string;
  /** Generated group ID once formed, nullable before formation or after group deletion. */
  group_id: string | null;
}
