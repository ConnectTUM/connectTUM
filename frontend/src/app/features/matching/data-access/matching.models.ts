import type { StudyGroupCreate, Weekday } from '../../groups/data-access/group.models';
import type { MatchingLimits, MeetingFormat, StudyPreferences } from '../../groups/data-access/study-preferences.models';

export const MATCHING_STATUSES = ['inactive', 'searching', 'proposal_pending', 'suspended', 'completed'] as const;
export const PROPOSAL_STATUSES = ['pending', 'completed', 'declined', 'expired', 'cancelled'] as const;
export const PARTICIPANT_DECISIONS = ['pending', 'accepted', 'declined'] as const;
export type MatchingStatus = (typeof MATCHING_STATUSES)[number];
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
export type ParticipantDecision = (typeof PARTICIPANT_DECISIONS)[number];

export interface MatchingAvailabilitySlot {
  weekday: Weekday;
  available_from: string;
  available_until: string;
}

export interface MatchingRequestUpsert extends StudyPreferences, MatchingLimits {
  course: string;
  availability: MatchingAvailabilitySlot[];
  meeting_formats: MeetingFormat[];
  campuses: string[];
}

export interface MatchingStateResponse {
  status: MatchingStatus;
  request_id: string | null;
  preferences: MatchingRequestUpsert | null;
  proposal_id: string | null;
  updated_at: string | null;
}

export interface MatchProposalResponse {
  id: string;
  status: ProposalStatus;
  group: StudyGroupCreate;
  partner_display_name: string;
  my_decision: ParticipantDecision;
  partner_decision: ParticipantDecision;
  created_at: string;
  expires_at: string;
  group_id: string | null;
}
