from datetime import time
from typing import Annotated, Self
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from app.enums.group import Weekday
from app.enums.matching import MatchingStatus, ParticipantDecision, ProposalStatus
from app.enums.study import MeetingFormat
from app.schemas.group import StudyGroupCreate
from app.schemas.study import MatchingLimits, StudyPreferences

Campus = Annotated[str, Field(min_length=1, max_length=50)]


class MatchingAvailabilitySlot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    weekday: Weekday
    available_from: time
    available_until: time

    @model_validator(mode="after")
    def validate_slot(self) -> Self:
        if (
            self.available_from.tzinfo is not None
            or self.available_until.tzinfo is not None
        ):
            raise ValueError("availability must use local times without offsets")
        if self.available_from >= self.available_until:
            raise ValueError("availability start must precede end")
        return self


class MatchingRequestUpsert(StudyPreferences, MatchingLimits):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    course: str = Field(min_length=1, max_length=150)
    availability: list[MatchingAvailabilitySlot] = Field(min_length=1, max_length=28)
    meeting_formats: list[MeetingFormat] = Field(min_length=1)
    campuses: list[Campus] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_matching_preferences(self) -> Self:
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


class MatchingStateResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: MatchingStatus
    request_id: UUID | None = None
    preferences: MatchingRequestUpsert | None = None
    proposal_id: UUID | None = None
    updated_at: AwareDatetime | None = None


class MatchProposalResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    status: ProposalStatus
    group: StudyGroupCreate
    partner_display_name: str
    my_decision: ParticipantDecision
    partner_decision: ParticipantDecision
    created_at: AwareDatetime
    expires_at: AwareDatetime
    group_id: UUID | None = None
