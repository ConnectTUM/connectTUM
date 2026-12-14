"""Contracts for creating, discovering and returning group listings."""

from datetime import datetime, time
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.enums.group import GroupType, Weekday
from app.enums.study import (
    AcademicAmbition,
    CollaborationPreference,
    MeetingFormat,
    StudyObjective,
)
from app.schemas.study import StudyPreferences


# Common listing fields for both creation variants and the group response.
# Description can be omitted or null, and capacity is a required total number
# of members, at least two. Services enforce capacity against membership rows.
class GroupBase(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        str_strip_whitespace=True,
    )

    description: str | None = None
    max_members: int = Field(ge=2)


def _check_time_order(start: time, end: time) -> None:
    """Require a nonempty window within a single local day.

    Args:
        start: The parsed opening time.
        end: The parsed closing time.

    Raises:
        ValueError: If the opening time is at or after the closing time.
        TypeError: If one time has an offset and the other is naive.
    """
    if start >= end:
        raise ValueError("start time must be before end time")


# Study variant of POST /groups, also used to persist and revalidate the
# concrete group specification in a matching proposal. Inherited settings
# strip text fields and reject undeclared fields.
class StudyGroupCreate(GroupBase):
    type: Literal[GroupType.STUDY]

    # The required display name and optional course code identify the course.
    # The service derives the normalized lookup key from the name.
    course_code: str | None = Field(default=None, max_length=50)
    course_name: str = Field(min_length=1, max_length=150)
    # Required objectives, ambition and collaboration preference use their
    # enum codes. A listing chooses a single meeting format. Omitted or null
    # campus is valid for online only. Physical formats require campus text.
    study_objectives: list[StudyObjective] = Field(min_length=1)
    academic_ambition: AcademicAmbition
    collaboration_preference: CollaborationPreference
    meeting_format: MeetingFormat
    campus: str | None = Field(default=None, min_length=1, max_length=50)

    # One required weekly meeting. Weekdays use Monday=1 through Sunday=7.
    # Boundaries are local times without offsets.
    weekday: Weekday
    start_time: time
    end_time: time

    @model_validator(mode="after")
    def validate_time_order(self) -> Self:
        """Check the parsed schedule, study preferences and campus requirement.

        Returns:
            The validated creation payload unchanged.

        Raises:
            ValueError: If comparable times form an empty or reversed window
                or both include offsets, if the format and campus disagree,
                or if objectives repeat.
            TypeError: If one time has an offset and the other is naive.
                Ordering is checked before offset presence.
        """
        _check_time_order(self.start_time, self.end_time)
        if self.start_time.tzinfo is not None or self.end_time.tzinfo is not None:
            raise ValueError("meeting times must use local times without offsets")
        StudyPreferences(
            study_objectives=self.study_objectives,
            academic_ambition=self.academic_ambition,
            collaboration_preference=self.collaboration_preference,
        )
        if self.meeting_format == MeetingFormat.ONLINE:
            if self.campus is not None:
                raise ValueError("online groups must not specify a campus")
        elif self.campus is None:
            raise ValueError("campus is required for physical meetings")
        return self


# Language variant of POST /groups. The language and the levels offered and
# sought are required free-text labels, trimmed and length-checked. The
# request body can validate, but this variant currently receives HTTP 501.
class LanguageGroupCreate(GroupBase):
    type: Literal[GroupType.LANGUAGE]

    language: str = Field(min_length=1, max_length=50)
    offered_level: str = Field(min_length=1, max_length=20)
    desired_level: str = Field(min_length=1, max_length=20)


# FastAPI selects the creation contract by the supplied study or language tag.
GroupCreate = Annotated[
    StudyGroupCreate | LanguageGroupCreate,
    Field(discriminator="type"),
]


# Query for GET /groups/search. The service looks for existing study groups
# by course-key or course-code equality and a meeting contained in the
# requested weekly window. Search carries no membership reservation.
class StudyGroupSearch(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        str_strip_whitespace=True,
    )
    # Required course name or code and a nonempty list of objective filters.
    # The service matches any objective overlap. This filter list may repeat
    # values, unlike the stored preferences of a group.
    course: str = Field(min_length=1, max_length=150)
    study_objectives: list[StudyObjective] = Field(min_length=1)
    # Omitted or null scalar preferences leave the corresponding filter off.
    # Campus and meeting format can be filtered independently.
    academic_ambition: AcademicAmbition | None = None
    collaboration_preference: CollaborationPreference | None = None
    meeting_format: MeetingFormat | None = None
    campus: str | None = Field(default=None, min_length=1, max_length=50)
    # Required availability on one weekday (Monday=1 through Sunday=7).
    weekday: Weekday
    available_from: time
    available_until: time

    @model_validator(mode="after")
    def validate_time_order(self) -> Self:
        """Require ordered local availability after parsing the query.

        Returns:
            The search criteria unchanged.

        Raises:
            ValueError: If a time includes an offset or the window has zero
                or negative duration.
        """
        if (
            self.available_from.tzinfo is not None
            or self.available_until.tzinfo is not None
        ):
            raise ValueError("availability must use local times without offsets")
        _check_time_order(self.available_from, self.available_until)
        return self


# Query for GET /groups with independent filters and offset pagination.
# Defaults allow discovery without a course, preference or schedule filter.
class GroupBrowse(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    # Only study listings can be browsed through this contract. The service
    # uses substring matching for course filters and overlap for objectives.
    # Omission defaults objectives to an empty list. Null is invalid for it.
    type: Literal[GroupType.STUDY] = GroupType.STUDY
    course: str | None = Field(default=None, min_length=1, max_length=150)
    study_objectives: list[StudyObjective] = Field(default_factory=list)
    academic_ambition: AcademicAmbition | None = None
    collaboration_preference: CollaborationPreference | None = None
    meeting_format: MeetingFormat | None = None
    campus: str | None = Field(default=None, min_length=1, max_length=50)
    # A weekday or a time window can be supplied independently. Missing and
    # null time bounds both mean no bound. If either bound has a value, both
    # must have values.
    weekday: Weekday | None = None
    available_from: time | None = None
    available_until: time | None = None
    # Page size and number of rows to skip, defaulting to 20 and zero.
    limit: int = Field(default=20, ge=1, le=100)
    offset: int = Field(default=0, ge=0, le=2147483647)

    @model_validator(mode="after")
    def validate_availability(self) -> Self:
        """Validate any supplied time window after parsing the query.

        Returns:
            The browse criteria unchanged.

        Raises:
            ValueError: If exactly one boundary has a value, either time
                includes an offset, or the end is at or before the start.
        """
        start, end = self.available_from, self.available_until
        if (start is None) != (end is None):
            raise ValueError("both availability boundaries are required")
        if start is not None and end is not None:
            if start.tzinfo is not None or end.tzinfo is not None:
                raise ValueError("availability must use local times without offsets")
            _check_time_order(start, end)
        return self


# Public listing assembled from ORM Group attributes and service-calculated
# membership data. The response represents both group types in one shape.
class GroupResponse(GroupBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    type: GroupType

    # Study details use the stored display course identifiers and preference
    # strings. Omitted or inapplicable attributes default to null. The internal
    # normalized lookup key is outside this response.
    course_code: str | None = None
    course_name: str | None = None
    study_objectives: list[str] | None = None
    academic_ambition: str | None = None
    collaboration_preference: str | None = None
    meeting_format: str | None = None
    campus: str | None = None

    # Stored local schedule, with weekday exposed as an integer. The creator
    # UUID is nullable and independent of the current membership.
    weekday: int | None = None
    start_time: time | None = None
    end_time: time | None = None
    created_by: UUID | None = None
    # Counts and membership are computed for the caller by the group service.
    # Defaults apply when constructing from ORM attributes alone.
    member_count: int = 0
    is_member: bool = False

    # Nullable language and level labels used by language listings.
    language: str | None = None
    offered_level: str | None = None
    desired_level: str | None = None

    # Required creation and update timestamps from the persisted group.
    created_at: datetime
    updated_at: datetime
