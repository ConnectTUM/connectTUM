from pydantic import BaseModel, Field


class ProfileUpdate(BaseModel):
    display_name: str | None = Field(default=None, max_length=100)
    degree_program: str | None = Field(default=None, max_length=150)
    semester: int | None = Field(default=None, ge=1, le=20)
    academic_goals: str | None = Field(default=None, max_length=2000)
