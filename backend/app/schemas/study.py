"""Reusable academic preferences and acceptable matching ranges."""

from typing import Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.enums.study import AcademicAmbition, CollaborationPreference, StudyObjective


class StudyPreferences(BaseModel):
    """Academic preferences shared by study groups and matching requests."""

    model_config = ConfigDict(extra="forbid")

    # Require at least one objective and one choice each for study ambition
    # and collaboration role. The enums supply the accepted wire codes.
    # Validation preserves objective order. Matching compares objective sets,
    # ranks ambitions and collaboration, and evaluates formats separately.
    study_objectives: list[StudyObjective] = Field(min_length=1)
    academic_ambition: AcademicAmbition
    collaboration_preference: CollaborationPreference

    @model_validator(mode="after")
    def validate_unique_objectives(self) -> Self:
        """Check for repeated objectives after conversion to enum values.

        Returns:
            The preference model with the original objective ordering.

        Raises:
            ValueError: If an objective occurs more than once.
        """
        if len(set(self.study_objectives)) != len(self.study_objectives):
            raise ValueError("study objectives must be unique")
        return self


class MatchingLimits(BaseModel):
    """Acceptable capacity and session duration ranges, in minutes."""

    model_config = ConfigDict(extra="forbid")

    # Capacity is a range in members, with each bound at least two. Session
    # duration is a range in whole minutes from 1 through 1440. All four
    # values are required strict integers. The compatibility service looks
    # for overlap between users' ranges and an availability window that fits.
    # The matching lifecycle also caps capacity at the database integer limit.
    min_capacity: int = Field(ge=2, strict=True)
    max_capacity: int = Field(ge=2, strict=True)
    min_session_duration: int = Field(ge=1, le=1440, strict=True)
    max_session_duration: int = Field(ge=1, le=1440, strict=True)

    @model_validator(mode="after")
    def validate_ranges(self) -> Self:
        """Check each pair of bounds after validating the individual fields.

        Returns:
            The unchanged ranges. Equal bounds express an exact requirement.

        Raises:
            ValueError: If the minimum exceeds the maximum for either range.
        """
        if self.min_capacity > self.max_capacity:
            raise ValueError("minimum capacity must not exceed maximum capacity")
        if self.min_session_duration > self.max_session_duration:
            raise ValueError("minimum duration must not exceed maximum duration")
        return self
