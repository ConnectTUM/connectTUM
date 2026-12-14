"""Check the application error catalog and exception interface.

The tests cover unique codes, immutable definitions and HTTPException
compatibility, including propagation of authentication and retry headers.
HTTP serialization is exercised separately in backend/tests/core/test_exceptions.py.
"""

from dataclasses import FrozenInstanceError

import pytest
from fastapi import HTTPException

from app.core.errors import (
    APIError,
    ERROR_DEFINITIONS,
    ErrorCode,
    ErrorDefinition,
)


@pytest.mark.parametrize(
    ("code", "status_code", "detail"),
    [
        (
            ErrorCode.REGISTRATION_FAILED,
            400,
            "Unable to create account",
        ),
        (
            ErrorCode.VERIFICATION_RESEND_FAILED,
            400,
            "Unable to resend verification code",
        ),
        (
            ErrorCode.INVALID_VERIFICATION_CODE,
            400,
            "Invalid or expired verification code",
        ),
        (
            ErrorCode.INVALID_CREDENTIALS,
            401,
            "Invalid email or password",
        ),
        (
            ErrorCode.MISSING_ACCESS_TOKEN,
            401,
            "Missing access token",
        ),
        (
            ErrorCode.INVALID_ACCESS_TOKEN,
            401,
            "Invalid or expired access token",
        ),
        (
            ErrorCode.MISSING_REFRESH_TOKEN,
            401,
            "Missing refresh token",
        ),
        (
            ErrorCode.INVALID_REFRESH_TOKEN,
            401,
            "Invalid or expired refresh token",
        ),
        (
            ErrorCode.ACCOUNT_VERIFICATION_REQUIRED,
            403,
            "Complete account verification before continuing",
        ),
        (
            ErrorCode.ACCOUNT_BANNED,
            403,
            "Account is banned",
        ),
        (
            ErrorCode.ACCOUNT_SUSPENDED,
            403,
            "Account is suspended",
        ),
        (
            ErrorCode.UNTRUSTED_ORIGIN,
            403,
            "Untrusted request origin",
        ),
        (
            ErrorCode.AUTH_RATE_LIMITED,
            429,
            "Too many authentication requests",
        ),
        (
            ErrorCode.DATABASE_ERROR,
            500,
            "An internal database error occurred",
        ),
        (
            ErrorCode.INVALID_AUTH_SERVICE_RESPONSE,
            502,
            "Invalid authentication service response",
        ),
        (
            ErrorCode.AUTH_SERVICE_UNAVAILABLE,
            503,
            "Authentication service unavailable",
        ),
        (
            ErrorCode.DATABASE_UNAVAILABLE,
            503,
            "Database temporarily unavailable",
        ),
    ],
)
def test_api_error_definition(code, status_code, detail):
    error = APIError(code)

    assert error.code == code
    assert error.status_code == status_code
    assert error.detail == detail
    assert error.headers is None


def test_all_error_codes_have_definitions():
    assert set(ERROR_DEFINITIONS) == set(ErrorCode)


def test_error_code_values_are_unique():
    values = [code.value for code in ErrorCode.__members__.values()]

    assert len(values) == len(set(values))


@pytest.mark.parametrize("code", list(ErrorCode))
def test_error_code_is_string(code):
    assert isinstance(code, str)
    assert code.value == code.name
    assert str(code) == code.value


def test_error_definition_is_immutable():
    definition = ErrorDefinition(
        status_code=403,
        detail="Account is banned",
    )

    with pytest.raises(FrozenInstanceError):
        # noinspection PyDataclass
        definition.status_code = 500


def test_api_error_inherits_http_exception():
    error = APIError(ErrorCode.ACCOUNT_BANNED)

    assert isinstance(error, HTTPException)


def test_api_error_can_be_caught_as_http_exception():
    with pytest.raises(HTTPException) as exc:
        raise APIError(ErrorCode.ACCOUNT_SUSPENDED)

    error = exc.value

    assert isinstance(error, APIError)
    assert error.code == ErrorCode.ACCOUNT_SUSPENDED
    assert error.status_code == 403
    assert error.detail == "Account is suspended"


def test_api_error_preserves_retry_after_header():
    error = APIError(
        ErrorCode.AUTH_RATE_LIMITED,
        headers={"Retry-After": "60"},
    )

    assert error.status_code == 429
    assert error.headers == {"Retry-After": "60"}


def test_api_error_preserves_authentication_header():
    error = APIError(
        ErrorCode.INVALID_ACCESS_TOKEN,
        headers={"WWW-Authenticate": "Bearer"},
    )

    assert error.status_code == 401
    assert error.headers == {"WWW-Authenticate": "Bearer"}


def test_api_error_preserves_multiple_headers():
    headers = {
        "Retry-After": "60",
        "Cache-Control": "no-store",
    }

    error = APIError(
        ErrorCode.AUTH_RATE_LIMITED,
        headers=headers,
    )

    assert error.headers == headers
