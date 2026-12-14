"""Authentication request bodies, internal sessions and public API responses.

These models ignore undeclared fields. Public responses expose only the
account or token fields declared by the response contract.
"""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.enums.user import UserRole, UserStatus


# Shared required email field for the public authentication request bodies.
# The 255-character bound and address parsing apply before the TUM domain check.
class EmailRequest(BaseModel):
    email: EmailStr = Field(max_length=255)

    @field_validator("email")
    @classmethod
    def validate_tum_email(cls, email: str) -> str:
        """Normalize an email address after EmailStr validation.

        Args:
            email: The parsed address accepted by the field.

        Returns:
            The trimmed, lowercased address used for account lookup.

        Raises:
            ValueError: If the address is outside tum.de and mytum.de.
        """
        email = email.strip().lower()

        if not email.endswith(("@tum.de", "@mytum.de")):
            raise ValueError("Email must be a valid TUM email address")

        return email


# Supply names for pending registration and the initial profile. Required
# names are trimmed before the 1–100 character bounds are applied. The
# password is sent unchanged to Supabase, which applies its own policy.
# Validating the address and password leaves identity verification pending.
class RegisterRequest(EmailRequest):
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=8)

    @field_validator("first_name", "last_name", mode="before")
    @classmethod
    def normalize_name(cls, name: str) -> str:
        """Trim a submitted name before the field checks type and length.

        Non-string input passes through to Pydantic for normal type handling.
        """
        return name.strip() if isinstance(name, str) else name

    @field_validator("password")
    @classmethod
    def validate_password(cls, password: str) -> str:
        """Check character requirements after the eight-character minimum.

        Args:
            password: The submitted password, including any whitespace.

        Returns:
            The original password. Letter and digit checks use Python's
            Unicode character classifications.

        Raises:
            ValueError: If the password lacks a letter or a digit.
        """
        if not any(character.isalpha() for character in password):
            raise ValueError("Password must contain at least one letter")

        if not any(character.isdigit() for character in password):
            raise ValueError("Password must contain at least one digit")

        return password


# The required six ASCII digits are text so leading zeroes survive. The
# service checks the local pending registration and its deadline, verifies
# the code through Supabase and checks the returned identity.
class VerifyEmailRequest(EmailRequest):
    code: str = Field(
        min_length=6,
        max_length=6,
        pattern=r"^[0-9]{6}$",
    )


# Resend identifies the pending registration by normalized email. Register
# and resend return a generic acknowledgement and the local verification
# window in seconds, including when no email is sent.
class ResendCodeRequest(EmailRequest):
    pass


# Sign-in requires a password string and forwards it verbatim. Registration
# password rules apply only when registering. Supabase verifies credentials,
# and the service checks the local account and its restrictions.
class LoginRequest(EmailRequest):
    password: str


# JSON response for verification, login and refresh. The access token is an
# opaque credential and expires_in is the provider's lifetime in seconds.
# token_type defaults to bearer if omitted. The route sets the refresh
# credential separately in an HttpOnly cookie.
class AuthResponse(BaseModel):
    access_token: str
    expires_in: int
    token_type: str = "bearer"


# Internal service contract built from a validated Supabase session. Includes
# a required refresh credential so the route can set or rotate the cookie.
class AuthSession(AuthResponse):
    refresh_token: str


# Account summary for GET /auth/me. The route uses the local account UUID,
# stored email and application role, and reports active with a null
# suspension deadline after its access checks. The model accepts the full
# UserStatus enum. suspended_until is required in the shape and nullable.
class CurrentUserResponse(BaseModel):
    id: UUID
    email: str
    role: UserRole
    status: UserStatus
    suspended_until: datetime | None
