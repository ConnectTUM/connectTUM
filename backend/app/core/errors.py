"""Define public application errors shared by services and HTTP handlers.

Each code selects an HTTP status and fixed detail. Callers can distinguish
failures that share a status, such as missing and invalid credentials,
without parsing message text. Ordinary HTTP exceptions and request
validation failures have separate response formats.
"""

from dataclasses import dataclass
from enum import StrEnum

from fastapi import HTTPException, status


# These string values appear in ErrorResponse and its generated JSON schema.
# The auth routes also inspect codes when deciding whether to clear a cookie
# or treat an invalid bearer as a successful logout.
class ErrorCode(StrEnum):
    REGISTRATION_FAILED = "REGISTRATION_FAILED"
    VERIFICATION_RESEND_FAILED = "VERIFICATION_RESEND_FAILED"
    INVALID_VERIFICATION_CODE = "INVALID_VERIFICATION_CODE"

    INVALID_CREDENTIALS = "INVALID_CREDENTIALS"
    MISSING_ACCESS_TOKEN = "MISSING_ACCESS_TOKEN"
    INVALID_ACCESS_TOKEN = "INVALID_ACCESS_TOKEN"
    MISSING_REFRESH_TOKEN = "MISSING_REFRESH_TOKEN"
    INVALID_REFRESH_TOKEN = "INVALID_REFRESH_TOKEN"

    ACCOUNT_VERIFICATION_REQUIRED = "ACCOUNT_VERIFICATION_REQUIRED"
    ACCOUNT_BANNED = "ACCOUNT_BANNED"
    ACCOUNT_SUSPENDED = "ACCOUNT_SUSPENDED"

    PROFILE_COMPLETION_REQUIRED = "PROFILE_COMPLETION_REQUIRED"
    REQUIRED_PROFILE_FIELDS_CANNOT_BE_CLEARED = (
        "REQUIRED_PROFILE_FIELDS_CANNOT_BE_CLEARED"
    )

    UNTRUSTED_ORIGIN = "UNTRUSTED_ORIGIN"

    AUTH_RATE_LIMITED = "AUTH_RATE_LIMITED"
    DATABASE_ERROR = "DATABASE_ERROR"
    INVALID_AUTH_SERVICE_RESPONSE = "INVALID_AUTH_SERVICE_RESPONSE"
    AUTH_SERVICE_UNAVAILABLE = "AUTH_SERVICE_UNAVAILABLE"
    DATABASE_UNAVAILABLE = "DATABASE_UNAVAILABLE"


@dataclass(frozen=True)
class ErrorDefinition:
    """Pair an HTTP status with the public detail for one application code."""

    status_code: int
    detail: str


ERROR_DEFINITIONS: dict[ErrorCode, ErrorDefinition] = {
    ErrorCode.REGISTRATION_FAILED: ErrorDefinition(
        status.HTTP_400_BAD_REQUEST,
        "Unable to create account",
    ),
    ErrorCode.VERIFICATION_RESEND_FAILED: ErrorDefinition(
        status.HTTP_400_BAD_REQUEST,
        "Unable to resend verification code",
    ),
    ErrorCode.INVALID_VERIFICATION_CODE: ErrorDefinition(
        status.HTTP_400_BAD_REQUEST,
        "Invalid or expired verification code",
    ),
    ErrorCode.INVALID_CREDENTIALS: ErrorDefinition(
        status.HTTP_401_UNAUTHORIZED,
        "Invalid email or password",
    ),
    ErrorCode.MISSING_ACCESS_TOKEN: ErrorDefinition(
        status.HTTP_401_UNAUTHORIZED,
        "Missing access token",
    ),
    ErrorCode.INVALID_ACCESS_TOKEN: ErrorDefinition(
        status.HTTP_401_UNAUTHORIZED,
        "Invalid or expired access token",
    ),
    ErrorCode.MISSING_REFRESH_TOKEN: ErrorDefinition(
        status.HTTP_401_UNAUTHORIZED,
        "Missing refresh token",
    ),
    ErrorCode.INVALID_REFRESH_TOKEN: ErrorDefinition(
        status.HTTP_401_UNAUTHORIZED,
        "Invalid or expired refresh token",
    ),
    ErrorCode.ACCOUNT_VERIFICATION_REQUIRED: ErrorDefinition(
        status.HTTP_403_FORBIDDEN,
        "Complete account verification before continuing",
    ),
    ErrorCode.ACCOUNT_BANNED: ErrorDefinition(
        status.HTTP_403_FORBIDDEN,
        "Account is banned",
    ),
    ErrorCode.ACCOUNT_SUSPENDED: ErrorDefinition(
        status.HTTP_403_FORBIDDEN,
        "Account is suspended",
    ),
    ErrorCode.PROFILE_COMPLETION_REQUIRED: ErrorDefinition(
        status.HTTP_403_FORBIDDEN,
        "Complete your profile before continuing",
    ),
    ErrorCode.REQUIRED_PROFILE_FIELDS_CANNOT_BE_CLEARED: ErrorDefinition(
        status.HTTP_409_CONFLICT,
        "Required profile fields cannot be cleared",
    ),
    ErrorCode.UNTRUSTED_ORIGIN: ErrorDefinition(
        status.HTTP_403_FORBIDDEN,
        "Untrusted request origin",
    ),
    ErrorCode.AUTH_RATE_LIMITED: ErrorDefinition(
        status.HTTP_429_TOO_MANY_REQUESTS,
        "Too many authentication requests",
    ),
    ErrorCode.DATABASE_ERROR: ErrorDefinition(
        status.HTTP_500_INTERNAL_SERVER_ERROR,
        "An internal database error occurred",
    ),
    ErrorCode.INVALID_AUTH_SERVICE_RESPONSE: ErrorDefinition(
        status.HTTP_502_BAD_GATEWAY,
        "Invalid authentication service response",
    ),
    ErrorCode.AUTH_SERVICE_UNAVAILABLE: ErrorDefinition(
        status.HTTP_503_SERVICE_UNAVAILABLE,
        "Authentication service unavailable",
    ),
    ErrorCode.DATABASE_UNAVAILABLE: ErrorDefinition(
        status.HTTP_503_SERVICE_UNAVAILABLE,
        "Database temporarily unavailable",
    ),
}


class APIError(HTTPException):
    """Carry a structured code through FastAPI's HTTP exception paths.

    The registered handler and the auth routes' direct response builder
    expose code and detail as sibling JSON fields.
    """

    def __init__(
        self,
        code: ErrorCode,
        *,
        headers: dict[str, str] | None = None,
    ) -> None:
        """Resolve the public response fields from the shared definitions.

        Args:
            code: Application error identifying the status and detail.
            headers: Optional response headers, such as a bearer challenge
                or a retry delay. These are separate from the JSON body.
        """
        definition = ERROR_DEFINITIONS[code]

        self.code = code

        super().__init__(
            status_code=definition.status_code,
            detail=definition.detail,
            headers=headers,
        )
