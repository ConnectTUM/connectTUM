from enum import StrEnum


class MatchingStatus(StrEnum):
    INACTIVE = "inactive"
    SEARCHING = "searching"
    PROPOSAL_PENDING = "proposal_pending"
    SUSPENDED = "suspended"
    COMPLETED = "completed"


class ProposalStatus(StrEnum):
    PENDING = "pending"
    COMPLETED = "completed"
    DECLINED = "declined"
    EXPIRED = "expired"
    CANCELLED = "cancelled"


class ParticipantDecision(StrEnum):
    PENDING = "pending"
    ACCEPTED = "accepted"
    DECLINED = "declined"
