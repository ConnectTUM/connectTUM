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


# GroupBase includes the common attributes of
# both group types.
class GroupBase(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        str_strip_whitespace=True,
    )

    description: str | None = None
    max_members: int = Field(ge=2)


def _check_time_order(start: time, end: time) -> None:
    if start >= end:
        raise ValueError("start time must be before end time")


# Request schema for creating study groups
class StudyGroupCreate(GroupBase):
    type: Literal[GroupType.STUDY]

    course_code: str | None = Field(default=None, max_length=50)
    course_name: str = Field(min_length=1, max_length=150)
    study_objectives: list[StudyObjective] = Field(min_length=1)
    academic_ambition: AcademicAmbition
    collaboration_preference: CollaborationPreference
    meeting_format: MeetingFormat
    campus: str | None = Field(default=None, min_length=1, max_length=50)

    weekday: Weekday
    start_time: time
    end_time: time

    @model_validator(mode="after")
    def validate_time_order(self) -> Self:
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


# Request schema for creating language listings
class LanguageGroupCreate(GroupBase):
    type: Literal[GroupType.LANGUAGE]

    language: str = Field(min_length=1, max_length=50)
    offered_level: str = Field(min_length=1, max_length=20)
    desired_level: str = Field(min_length=1, max_length=20)


GroupCreate = Annotated[
    StudyGroupCreate | LanguageGroupCreate,
    Field(discriminator="type"),
]


class StudyGroupSearch(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        str_strip_whitespace=True,
    )
    course: str = Field(min_length=1, max_length=150)
    study_objectives: list[StudyObjective] = Field(min_length=1)
    academic_ambition: AcademicAmbition | None = None
    collaboration_preference: CollaborationPreference | None = None
    meeting_format: MeetingFormat | None = None
    campus: str | None = Field(default=None, min_length=1, max_length=50)
    weekday: Weekday
    available_from: time
    available_until: time

    @model_validator(mode="after")
    def validate_time_order(self) -> Self:
        if (
            self.available_from.tzinfo is not None
            or self.available_until.tzinfo is not None
        ):
            raise ValueError("availability must use local times without offsets")
        _check_time_order(self.available_from, self.available_until)
        return self


class GroupBrowse(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    type: Literal[GroupType.STUDY] = GroupType.STUDY
    course: str | None = Field(default=None, min_length=1, max_length=150)
    study_objectives: list[StudyObjective] = Field(default_factory=list)
    academic_ambition: AcademicAmbition | None = None
    collaboration_preference: CollaborationPreference | None = None
    meeting_format: MeetingFormat | None = None
    campus: str | None = Field(default=None, min_length=1, max_length=50)
    weekday: Weekday | None = None
    available_from: time | None = None
    available_until: time | None = None
    limit: int = Field(default=20, ge=1, le=100)
    offset: int = Field(default=0, ge=0, le=2147483647)

    @model_validator(mode="after")
    def validate_availability(self) -> Self:
        start, end = self.available_from, self.available_until
        if (start is None) != (end is None):
            raise ValueError("both availability boundaries are required")
        if start is not None and end is not None:
            if start.tzinfo is not None or end.tzinfo is not None:
                raise ValueError("availability must use local times without offsets")
            _check_time_order(start, end)
        return self


# Response schema for groups
class GroupResponse(GroupBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    type: GroupType

    course_code: str | None = None
    course_name: str | None = None
    study_objectives: list[str] | None = None
    academic_ambition: str | None = None
    collaboration_preference: str | None = None
    meeting_format: str | None = None
    campus: str | None = None

    weekday: int | None = None
    start_time: time | None = None
    end_time: time | None = None
    created_by: UUID | None = None
    member_count: int = 0
    is_member: bool = False

    language: str | None = None
    offered_level: str | None = None
    desired_level: str | None = None

    created_at: datetime
    updated_at: datetime
