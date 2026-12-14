"""Check required and optional bearer parsing against synthetic ASGI headers.

The cases exercise header count, scheme, token presence and whitespace
handling, plus the shared OpenAPI security scheme name. The token strings
never reach identity lookup or cryptographic verification.
"""

import pytest
from fastapi import Request
from fastapi.security import HTTPAuthorizationCredentials

from app.core.auth import bearer, optional_bearer
from app.core.errors import APIError, ErrorCode


def create_request(
    authorization_values: list[str],
) -> Request:
    """Build an ASGI request that retains repeated Authorization headers."""
    return Request(
        {
            "type": "http",
            "headers": [
                (b"authorization", value.encode("latin-1"))
                for value in authorization_values
            ],
        }
    )


@pytest.mark.anyio
@pytest.mark.parametrize(
    "authorization_values",
    [
        [],
        [""],
        [" "],
        ["   "],
        ["Bearer"],
        ["Bearer "],
        ["Bearer    "],
        ["bearer"],
        ["BEARER"],
    ],
)
async def test_required_bearer_rejects_missing_token(
    authorization_values,
):
    request = create_request(authorization_values)

    with pytest.raises(APIError) as exc_info:
        await bearer(request)

    error = exc_info.value

    assert error.code == ErrorCode.MISSING_ACCESS_TOKEN
    assert error.status_code == 401
    assert error.detail == "Missing access token"
    assert error.headers == {"WWW-Authenticate": "Bearer"}


@pytest.mark.anyio
@pytest.mark.parametrize(
    "authorization_values",
    [
        ["Basic test-token"],
        ["Basic"],
        ["Digest test-token"],
        ["Token test-token"],
        ["test-token"],
        ["Bearer test token"],
        ["Bearer test\ttoken"],
        ["Bearer\ttest-token"],
        [" Bearer test-token"],
    ],
)
async def test_required_bearer_rejects_malformed_credentials(
    authorization_values,
):
    request = create_request(authorization_values)

    with pytest.raises(APIError) as exc_info:
        await bearer(request)

    error = exc_info.value

    assert error.code == ErrorCode.INVALID_ACCESS_TOKEN
    assert error.status_code == 401
    assert error.detail == "Invalid or expired access token"
    assert error.headers == {"WWW-Authenticate": "Bearer"}


@pytest.mark.anyio
@pytest.mark.parametrize(
    "authorization_values",
    [
        ["Bearer first-token", "Bearer second-token"],
        ["Bearer test-token", "Bearer test-token"],
        ["Basic test-token", "Bearer test-token"],
        ["Bearer test-token", "Basic test-token"],
        ["", "Bearer test-token"],
        ["Bearer test-token", ""],
        ["", ""],
    ],
)
async def test_required_bearer_rejects_duplicate_headers(
    authorization_values,
):
    request = create_request(authorization_values)

    with pytest.raises(APIError) as exc_info:
        await bearer(request)

    error = exc_info.value

    assert error.code == ErrorCode.INVALID_ACCESS_TOKEN
    assert error.status_code == 401
    assert error.detail == "Invalid or expired access token"
    assert error.headers == {"WWW-Authenticate": "Bearer"}


@pytest.mark.anyio
@pytest.mark.parametrize(
    "scheme",
    [
        "Bearer",
        "bearer",
        "BEARER",
        "bEaReR",
    ],
)
async def test_required_bearer_accepts_valid_credentials(scheme):
    request = create_request([f"{scheme} test-access-token"])

    credentials = await bearer(request)

    assert isinstance(credentials, HTTPAuthorizationCredentials)
    assert credentials.scheme.lower() == "bearer"
    assert credentials.credentials == "test-access-token"


@pytest.mark.anyio
@pytest.mark.parametrize(
    "authorization",
    [
        "Bearer  test-token",
        "Bearer test-token ",
        "Bearer    test-token   ",
    ],
)
async def test_required_bearer_accepts_surrounding_token_spaces(
    authorization,
):
    request = create_request([authorization])

    credentials = await bearer(request)

    assert isinstance(credentials, HTTPAuthorizationCredentials)
    assert credentials.scheme.lower() == "bearer"
    assert credentials.credentials == "test-token"


@pytest.mark.anyio
@pytest.mark.parametrize(
    "token",
    [
        "test-token",
        "header.payload.signature",
        "abc123",
        "ABC123",
        "abc-def_123",
    ],
)
async def test_required_bearer_preserves_token_value(token):
    request = create_request([f"Bearer {token}"])

    credentials = await bearer(request)

    assert credentials.credentials == token


@pytest.mark.anyio
@pytest.mark.parametrize(
    "authorization_values",
    [
        [],
        [""],
        ["Bearer"],
        ["Bearer "],
        ["Basic test-token"],
        ["Digest test-token"],
    ],
)
async def test_optional_bearer_remains_optional(
    authorization_values,
):
    request = create_request(authorization_values)

    credentials = await optional_bearer(request)

    assert credentials is None


@pytest.mark.anyio
async def test_optional_bearer_accepts_valid_credentials():
    request = create_request(["Bearer test-access-token"])

    credentials = await optional_bearer(request)

    assert isinstance(credentials, HTTPAuthorizationCredentials)
    assert credentials.scheme.lower() == "bearer"
    assert credentials.credentials == "test-access-token"


def test_bearer_dependencies_share_security_scheme_name():
    assert bearer.scheme_name == "HTTPBearer"
    assert optional_bearer.scheme_name == "HTTPBearer"
