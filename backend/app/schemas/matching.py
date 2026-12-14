"""Request, state and proposal contracts for study partner matching."""

from datetime import time
from typing import Annotated, Self
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from app.enums.group import Weekday
from app.enums.matching import MatchingStatus, ParticipantDecision, ProposalStatus
from app.enums.study import MeetingFormat
from app.schemas.group import StudyGroupCreate
from app.schemas.study import MatchingLimits, StudyPreferences

# Length-bounded campus text. The matching service canonicalizes these
# values for comparison and rejects duplicates created by normalization.
Campus = Annotated[str, Field(min_length=1, max_length=50)]


# One required weekly availability window in the request and its response
# snapshot. Weekday follows Monday=1 through Sunday=7. Both bounds are local
# times without offsets and apply to the same day.
class MatchingAvailabilitySlot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    weekday: Weekday
    available_from: time
    available_until: time

    @model_validator(mode="after")
    def validate_slot(self) -> Self:
        """Check a parsed slot before matching uses it as a local interval.

        Returns:
            The slot unchanged.

        Raises:
            ValueError: If either time has an offset or the end is at or
                before the start.
        """
        if (
            self.available_from.tzinfo is not None
            or self.available_until.tzinfo is not None
        ):
            raise ValueError("availability must use local times without offsets")
        if self.available_from >= self.available_until:
            raise ValueError("availability start must precede end")
        return self


# Full preference submission for PUT /matching/me, also reused to validate
# saved preferences in state responses. Inherits required academic choices
# and capacity and duration ranges. Status, owner and versions are supplied
# by the application. Pair compatibility and state transitions are evaluated
# by the matching services.
class MatchingRequestUpsert(StudyPreferences, MatchingLimits):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    # Trim the course label for display and the campus strings. The service
    # derives the lookup course key. Availability needs 1–28 slots, and the
    # request must list at least one meeting format it accepts.
    course: str = Field(min_length=1, max_length=150)
    availability: list[MatchingAvailabilitySlot] = Field(min_length=1, max_length=28)
    meeting_formats: list[MeetingFormat] = Field(min_length=1)
    # Omission means an empty campus list. Explicit null is invalid.
    campuses: list[Campus] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_matching_preferences(self) -> Self:
        """Check distinct choices and campus selection after field parsing.

        Slot equality compares the weekday and both parsed times. Different
        windows may overlap. Campus equality uses the trimmed strings at
        this stage, before service-level canonicalization.

        Returns:
            The preferences with their list ordering unchanged.

        Raises:
            ValueError: If a slot, meeting format or campus repeats, or if
                campuses are absent for in-person or hybrid matching or
                present for an online-only request.
        """
        slots = [
            (s.weekday, s.available_from, s.available_until) for s in self.availability
        ]
        if len(set(slots)) != len(slots):
            raise ValueError("availability slots must be unique")
        if len(set(self.meeting_formats)) != len(self.meeting_formats):
            raise ValueError("meeting formats must be unique")
        if len(set(self.campuses)) != len(self.campuses):
            raise ValueError("campuses must be unique")
        physical = any(f != MeetingFormat.ONLINE for f in self.meeting_formats)
        if physical != bool(self.campuses):
            raise ValueError(
                "campuses are required exactly when physical formats are accepted"
            )
        return self


# Caller-specific state returned by the matching lifecycle endpoints. Before
# a request exists, the view reports inactive and leaves the other fields
# null. Saved requests have an ID, preferences and a time-zone-aware update
# instant even after stopping. proposal_id identifies an active participation
# when one is found for a proposal_pending request.
class MatchingStateResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: MatchingStatus
    request_id: UUID | None = None
    preferences: MatchingRequestUpsert | None = None
    proposal_id: UUID | None = None
    updated_at: AwareDatetime | None = None


# View of a proposal for a participant, returned on reads and decisions. The
# lifecycle and view services enforce access and use stored state.
class MatchProposalResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    status: ProposalStatus
    # Concrete group specification revalidated from stored JSONB, with
    # a selected schedule, format and capacity.
    group: StudyGroupCreate
    # Display name is assembled by the view, typically given name and last
    # initial, with a fallback. Decisions are relative to the caller.
    partner_display_name: str
    my_decision: ParticipantDecision
    partner_decision: ParticipantDecision
    # Required time-zone-aware creation and expiry instants. The lifecycle
    # enforces the deadline. The result group ID defaults to null until a
    # group is formed and can be null again if that group is deleted.
    created_at: AwareDatetime
    expires_at: AwareDatetime
    group_id: UUID | None = None
