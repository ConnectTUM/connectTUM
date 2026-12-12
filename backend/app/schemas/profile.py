from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator

from app.core.profile import is_profile_complete


class LearningLanguage(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    language: str = Field(min_length=1, max_length=50)
    proficiency: str = Field(min_length=1, max_length=20)
    goal: str = Field(min_length=1)


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    first_name: str | None = Field(default=None, min_length=1, max_length=100)
    last_name: str | None = Field(default=None, min_length=1, max_length=100)
    degree_program: str | None = Field(default=None, min_length=1, max_length=150)
    degree_level: str | None = Field(default=None, min_length=1, max_length=30)
    semester: int | None = Field(default=None, ge=1, le=20)
    bio: str | None = None
    native_language: str | None = Field(default=None, min_length=1, max_length=50)
    learning_languages: list[LearningLanguage] | None = None
    academic_goals: str | None = Field(default=None, max_length=2000)

    @field_validator("first_name", "last_name")
    @classmethod
    def validate_name(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("Name cannot be null")

        return value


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
    created_at: datetime
    updated_at: datetime

    @computed_field
    @property
    def is_complete(self) -> bool:
        return is_profile_complete(self)
