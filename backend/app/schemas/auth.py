from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.enums.user import UserRole, UserStatus


class EmailRequest(BaseModel):
    email: EmailStr = Field(max_length=255)

    @field_validator("email")
    @classmethod
    def validate_tum_email(cls, email: str) -> str:
        email = email.strip().lower()

        if not email.endswith(("@tum.de", "@mytum.de")):
            raise ValueError("Email must be a valid TUM email address")

        return email


class RegisterRequest(EmailRequest):
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=8)

    @field_validator("first_name", "last_name", mode="before")
    @classmethod
    def normalize_name(cls, name: str) -> str:
        return name.strip() if isinstance(name, str) else name

    @field_validator("password")
    @classmethod
    def validate_password(cls, password: str) -> str:
        if not any(character.isalpha() for character in password):
            raise ValueError("Password must contain at least one letter")

        if not any(character.isdigit() for character in password):
            raise ValueError("Password must contain at least one digit")

        return password


class VerifyEmailRequest(EmailRequest):
    code: str = Field(
        min_length=6,
        max_length=6,
        pattern=r"^[0-9]{6}$",
    )


class ResendCodeRequest(EmailRequest):
    pass


class LoginRequest(EmailRequest):
    password: str


class AuthResponse(BaseModel):
    access_token: str
    expires_in: int
    token_type: str = "bearer"


class AuthSession(AuthResponse):
    refresh_token: str


class CurrentUserResponse(BaseModel):
    id: UUID
    email: str
    role: UserRole
    status: UserStatus
    suspended_until: datetime | None
