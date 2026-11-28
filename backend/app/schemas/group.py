from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.enums.group import GroupType


#GroupBase includes the common attributes of
#both group types.
class GroupBase(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        str_strip_whitespace=True,
    )

    description: str | None = None
    max_members: int = Field(ge=2)



#Request schema for creating study groups
class StudyGroupCreate(GroupBase):
    type: Literal[GroupType.STUDY]

    course_code: str | None = Field(default=None, max_length=50)
    course_name: str = Field(min_length=1, max_length=150)
    academic_goal: str = Field(min_length=1, max_length=255)



#Request schema for creating language listings
class LanguageGroupCreate(GroupBase):
    type: Literal[GroupType.LANGUAGE]

    language: str = Field(min_length=1, max_length=50)
    offered_level: str = Field(min_length=1, max_length=20)
    desired_level: str = Field(min_length=1, max_length=20)



GroupCreate = Annotated[
    StudyGroupCreate | LanguageGroupCreate,
    Field(discriminator="type"),
]



#Response schema for groups
class GroupResponse(GroupBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    type: GroupType

    course_code: str | None = None
    course_name: str | None = None
    academic_goal: str | None = None

    language: str | None = None
    offered_level: str | None = None
    desired_level: str | None = None

    created_at: datetime
    updated_at: datetime


