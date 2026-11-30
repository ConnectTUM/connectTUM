import re
from pydantic import BaseModel, EmailStr, Field, field_validator


class RegisterRequest(BaseModel):
    email: EmailStr
    username: str
    password: str

    @field_validator("email")
    @classmethod
    def validate_tum_email(cls, email: str) -> str:
        email = email.strip().lower()
        if not email.endswith("@tum.de") and not email.endswith("@mytum.de"):
            raise ValueError("Email must be a valid TUM email address")
        return email

    @field_validator("username")
    @classmethod
    def validate_username(cls, username: str) -> str:
        username = username.strip()
        if not re.fullmatch(r"^[a-zA-Z0-9_.]{2,29}", username):
            raise ValueError(
                "Username must be 2-29 characters long and can only contain letters, numbers, underscores and dots"
            )
        return username

    @field_validator("password")
    @classmethod
    def validate_password(cls, password: str) -> str:
        if len(password) < 8:
            raise ValueError("Password must be at least 8 characters long")
        return password


class VerifyEmailRequest(BaseModel):
    email: EmailStr
    code: str = Field(min_length=6, max_length=6)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, email: str) -> str:
        return email.strip().lower()


class ResendCodeRequest(BaseModel):
    email: EmailStr


class LoginRequest(BaseModel):
    username: str
    password: str


class AuthResponse(BaseModel):
    access_token: str
    refresh_token: str
    expires_in: int
    token_type: str = "bearer"
