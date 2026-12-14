"""Partial profile updates and responses used by the onboarding flow."""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator

from app.core.profile import is_profile_complete


# Nested language entry shared by profile PATCH and response contracts.
# All three values are required nonblank text after trimming. Proficiency is
# a user-supplied label, and goal is free text. The profile service persists
# the dumped entries as JSONB objects.
class LearningLanguage(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    language: str = Field(min_length=1, max_length=50)
    proficiency: str = Field(min_length=1, max_length=20)
    goal: str = Field(min_length=1)


# PATCH /profiles/me applies only explicitly supplied fields. The service uses
# model_dump(exclude_unset=True), so omitted fields keep their stored values.
# Explicit null requests clearing where permitted. The service checks the
# stored profile and denies clearing completeness fields on a complete
# non-admin profile.
class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    # Registration supplies the initial names. If PATCH includes a name, it
    # must be nonblank text after trimming.
    first_name: str | None = Field(default=None, min_length=1, max_length=100)
    last_name: str | None = Field(default=None, min_length=1, max_length=100)
    # Degree program and level are text, and semester is the study term number
    # accepted from 1 through 20. These fields can be unset during onboarding.
    degree_program: str | None = Field(default=None, min_length=1, max_length=150)
    degree_level: str | None = Field(default=None, min_length=1, max_length=30)
    semester: int | None = Field(default=None, ge=1, le=20)
    # Optional biography and self-reported native language. The latter must
    # be nonblank when supplied as text and contributes to completeness.
    bio: str | None = None
    native_language: str | None = Field(default=None, min_length=1, max_length=50)
    # A supplied list replaces all entries, including [] to store an empty
    # list. Null clears the JSONB column. Academic goals are optional free text.
    learning_languages: list[LearningLanguage] | None = None
    academic_goals: str | None = Field(default=None, max_length=2000)

    @field_validator("first_name", "last_name")
    @classmethod
    def validate_name(cls, value: str | None) -> str:
        """Reject an explicit null after trimming and field validation.

        Omission leaves the default unvalidated and the name outside the set
        of fields to be written.

        Args:
            value: A supplied name after normal string validation, or null.

        Returns:
            The validated name unchanged.

        Raises:
            ValueError: If the client explicitly supplies null.
        """
        if value is None:
            raise ValueError("Name cannot be null")

        return value


# GET and PATCH validate this response from the ORM Profile. The ID is the
# owning user UUID. The names are required. Academic, language and free-text
# profile data use required keys that allow null, so incomplete profiles can
# be returned during onboarding.
class ProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    first_name: str
    last_name: str
    degree_program: str | None
    degree_level: str | None
    semester: int | None
    bio: str | None
    native_language: str | None
    learning_languages: list[LearningLanguage] | None
    academic_goals: str | None
    # Persistence timestamps reflect profile creation and the latest update.
    created_at: datetime
    updated_at: datetime

    # Serialization adds this read-only flag using the same predicate as
    # onboarding. It requires nonblank names, degree program, degree level and
    # native language, plus an integer semester from 1 through 20. Calling the
    # property evaluates the current values without modifying them.
    @computed_field
    @property
    def is_complete(self) -> bool:
        return is_profile_complete(self)
