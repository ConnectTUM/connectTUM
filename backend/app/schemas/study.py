from typing import Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.enums.study import AcademicAmbition, CollaborationPreference, StudyObjective


class StudyPreferences(BaseModel):
    """Academic preferences shared by study groups and matching requests."""

    model_config = ConfigDict(extra="forbid")

    study_objectives: list[StudyObjective] = Field(min_length=1)
    academic_ambition: AcademicAmbition
    collaboration_preference: CollaborationPreference

    @model_validator(mode="after")
    def validate_unique_objectives(self) -> Self:
        if len(set(self.study_objectives)) != len(self.study_objectives):
            raise ValueError("study objectives must be unique")
        return self


class MatchingLimits(BaseModel):
    """Acceptable capacity and session duration ranges, in minutes."""

    model_config = ConfigDict(extra="forbid")

    min_capacity: int = Field(ge=2, strict=True)
    max_capacity: int = Field(ge=2, strict=True)
    min_session_duration: int = Field(ge=1, le=1440, strict=True)
    max_session_duration: int = Field(ge=1, le=1440, strict=True)

    @model_validator(mode="after")
    def validate_ranges(self) -> Self:
        if self.min_capacity > self.max_capacity:
            raise ValueError("minimum capacity must not exceed maximum capacity")
        if self.min_session_duration > self.max_session_duration:
            raise ValueError("minimum duration must not exceed maximum duration")
        return self
