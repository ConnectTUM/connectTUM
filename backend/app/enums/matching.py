"""State codes for requests, proposals and recorded participant decisions.

Corresponding PostgreSQL checks restrict the stored strings. The matching
services enforce transitions and the relationships between these states.
"""

from enum import StrEnum


# A user's persisted request can be reused across search attempts. The state
# API also reports inactive when the user has never submitted a request.
class MatchingStatus(StrEnum):
    # Search has stopped, with saved preferences available for a later upsert.
    INACTIVE = "inactive"
    # Available for candidate selection, subject to participation checks.
    SEARCHING = "searching"
    # On hold while a proposal awaits its outcome. Reconciliation can restore
    # searching if the request has lost its active participation.
    PROPOSAL_PENDING = "proposal_pending"
    # Paused after a proposal expired without this participant accepting.
    # Resume or a new preferences submission can return it to searching.
    SUSPENDED = "suspended"
    # Search ended in a group after mutual acceptance. An upsert can start a
    # new search with the same request row.
    COMPLETED = "completed"


# Pending is the live proposal state. Each other state closes participation
# and can suppress a repeat pairing while both preference versions match.
class ProposalStatus(StrEnum):
    # Open for decisions until closed or the expiry deadline is reached.
    PENDING = "pending"
    # Both participants accepted and the service formed a study group.
    COMPLETED = "completed"
    # A participant rejected the proposal, releasing pending requests.
    DECLINED = "declined"
    # The deadline was reached before completion. Pending requests return to
    # searching after an acceptance or become suspended without one.
    EXPIRED = "expired"
    # A pending match was abandoned after a stop or preference change, or
    # reconciliation found an incomplete proposal.
    CANCELLED = "cancelled"


# Decisions are per participant. The lifecycle accepts decisions on eligible
# pending proposals and permits replay of the same recorded decision.
class ParticipantDecision(StrEnum):
    # No response recorded. This can remain in closed proposal history.
    PENDING = "pending"
    # Consent recorded. The first acceptance leaves the proposal pending.
    ACCEPTED = "accepted"
    # Rejection recorded, closing the proposal.
    DECLINED = "declined"
