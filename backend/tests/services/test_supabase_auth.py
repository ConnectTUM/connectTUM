"""Exercise the Supabase Auth HTTP adapter with synthetic provider responses.

HTTPX mock transport covers request construction and response validation.
Injected failures test operation-specific translation, refresh error
precedence, malformed responses, redirects and Retry-After filtering.
No request reaches a live Supabase project.
"""

import asyncio
from uuid import uuid4

import httpx
import pytest

from app.core.config import settings
from app.core.errors import APIError, ErrorCode
from app.services import supabase_auth


@pytest.fixture
def auth_user_data():
    return {
        "id": str(uuid4()),
        "email": "student@tum.de",
        "identities": [{"provider": "email"}],
        "email_confirmed_at": "2026-11-30T12:00:00Z",
    }


@pytest.fixture
def auth_session_data(auth_user_data):
    return {
        "access_token": "test-access-token",
        "refresh_token": "test-refresh-token",
        "expires_in": 3600,
        "token_type": "bearer",
        "user": auth_user_data,
    }


@pytest.fixture
def mock_supabase(monkeypatch):
    """Route real HTTPX request construction through a per-test handler.

    Pytest restores the original client factory after the test.
    """
    original_client = httpx.AsyncClient

    def configure(handler):
        transport = httpx.MockTransport(handler)

        def create_client(*args, **kwargs):
            kwargs["transport"] = transport
            return original_client(*args, **kwargs)

        monkeypatch.setattr(
            httpx,
            original_client.__name__,
            create_client,
        )

    return configure


def test_auth_headers_without_token():
    headers = supabase_auth.auth_headers()

    assert headers["apikey"] == settings.supabase_publishable_key
    assert headers["Content-Type"] == "application/json"
    assert "Authorization" not in headers


def test_auth_headers_with_token():
    headers = supabase_auth.auth_headers("test-token")

    assert headers["Authorization"] == "Bearer test-token"
    assert headers["apikey"] == settings.supabase_publishable_key


def test_successful_signup(mock_supabase, auth_user_data):
    def handler(request):
        assert request.method == "POST"
        assert request.url.path == "/auth/v1/signup"

        return httpx.Response(200, json=auth_user_data)

    mock_supabase(handler)

    user = asyncio.run(
        supabase_auth.signup(
            "student@tum.de",
            "TestPassword123",
        )
    )

    assert str(user.id) == auth_user_data["id"]
    assert user.email == auth_user_data["email"]


def test_failed_signup(mock_supabase):
    mock_supabase(
        lambda request: httpx.Response(400, json={"error_code": "weak_password"})
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(
            supabase_auth.signup(
                "student@tum.de",
                "TestPassword123",
            )
        )

    assert exc.value.status_code == 400
    assert exc.value.code == ErrorCode.REGISTRATION_FAILED
    assert exc.value.detail == "Unable to create account"


def test_successful_sign_in(mock_supabase, auth_session_data):
    def handler(request):
        assert request.method == "POST"
        assert request.url.path == "/auth/v1/token"
        assert request.url.params["grant_type"] == "password"

        return httpx.Response(200, json=auth_session_data)

    mock_supabase(handler)

    session = asyncio.run(
        supabase_auth.sign_in(
            "student@tum.de",
            "TestPassword123",
        )
    )

    assert session.access_token == "test-access-token"
    assert session.refresh_token == "test-refresh-token"
    assert session.expires_in == 3600


@pytest.mark.parametrize("upstream_status", [400, 401, 403])
def test_invalid_credentials(mock_supabase, upstream_status):
    mock_supabase(
        lambda request: httpx.Response(
            upstream_status, json={"error_code": "invalid_credentials"}
        )
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(
            supabase_auth.sign_in(
                "student@tum.de",
                "WrongPassword123",
            )
        )

    assert exc.value.status_code == 401
    assert exc.value.code == ErrorCode.INVALID_CREDENTIALS
    assert exc.value.detail == "Invalid email or password"


def test_successful_email_verification(mock_supabase, auth_session_data):
    def handler(request):
        assert request.method == "POST"
        assert request.url.path == "/auth/v1/verify"

        return httpx.Response(200, json=auth_session_data)

    mock_supabase(handler)

    session = asyncio.run(
        supabase_auth.verify_email(
            "student@tum.de",
            "123456",
        )
    )

    assert session.access_token == "test-access-token"


def test_invalid_verification_code(mock_supabase):
    mock_supabase(
        lambda request: httpx.Response(400, json={"error_code": "otp_expired"})
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(
            supabase_auth.verify_email(
                "student@tum.de",
                "000000",
            )
        )

    assert exc.value.status_code == 400
    assert exc.value.code == ErrorCode.INVALID_VERIFICATION_CODE
    assert exc.value.detail == "Invalid or expired verification code"


def test_successful_resend(mock_supabase):
    def handler(request):
        assert request.method == "POST"
        assert request.url.path == "/auth/v1/resend"

        return httpx.Response(200)

    mock_supabase(handler)

    result = asyncio.run(supabase_auth.resend_verification("student@tum.de"))

    assert result is None


def test_failed_resend(mock_supabase):
    mock_supabase(
        lambda request: httpx.Response(400, json={"error_code": "validation_failed"})
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(supabase_auth.resend_verification("student@tum.de"))

    assert exc.value.status_code == 400
    assert exc.value.code == ErrorCode.VERIFICATION_RESEND_FAILED
    assert exc.value.detail == "Unable to resend verification code"


def test_get_current_auth_user(mock_supabase, auth_user_data):
    def handler(request):
        assert request.method == "GET"
        assert request.url.path == "/auth/v1/user"
        assert request.headers["Authorization"] == "Bearer test-token"

        return httpx.Response(200, json=auth_user_data)

    mock_supabase(handler)

    user = asyncio.run(supabase_auth.get_current_auth_user("test-token"))

    assert str(user.id) == auth_user_data["id"]


def test_invalid_access_token(mock_supabase):
    mock_supabase(lambda request: httpx.Response(401, json={"error_code": "bad_jwt"}))

    with pytest.raises(APIError) as exc:
        asyncio.run(supabase_auth.get_current_auth_user("invalid-token"))

    assert exc.value.status_code == 401
    assert exc.value.code == ErrorCode.INVALID_ACCESS_TOKEN
    assert exc.value.detail == "Invalid or expired access token"


def test_rate_limit(mock_supabase):
    mock_supabase(lambda request: httpx.Response(429))

    with pytest.raises(APIError) as exc:
        asyncio.run(
            supabase_auth.sign_in(
                "student@tum.de",
                "TestPassword123",
            )
        )

    assert exc.value.status_code == 429
    assert exc.value.code == ErrorCode.AUTH_RATE_LIMITED
    assert exc.value.detail == "Too many authentication requests"


@pytest.mark.parametrize("upstream_status", [500, 502, 503, 504])
def test_upstream_server_error(mock_supabase, upstream_status):
    mock_supabase(lambda request: httpx.Response(upstream_status))

    with pytest.raises(APIError) as exc:
        asyncio.run(
            supabase_auth.sign_in(
                "student@tum.de",
                "TestPassword123",
            )
        )

    assert exc.value.status_code == 503
    assert exc.value.code == ErrorCode.AUTH_SERVICE_UNAVAILABLE
    assert exc.value.detail == "Authentication service unavailable"


@pytest.mark.parametrize(
    "error_type",
    [httpx.ConnectError, httpx.ReadTimeout],
)
def test_network_failure(mock_supabase, error_type):
    def handler(request):
        raise error_type("Connection failed", request=request)

    mock_supabase(handler)

    with pytest.raises(APIError) as exc:
        asyncio.run(
            supabase_auth.sign_in(
                "student@tum.de",
                "TestPassword123",
            )
        )

    assert exc.value.status_code == 503
    assert exc.value.code == ErrorCode.AUTH_SERVICE_UNAVAILABLE
    assert exc.value.detail == "Authentication service unavailable"


@pytest.mark.parametrize(
    "response_data",
    [
        {},
        {"access_token": "token"},
        {"unexpected": "value"},
    ],
)
def test_malformed_auth_response(mock_supabase, response_data):
    mock_supabase(lambda request: httpx.Response(200, json=response_data))

    with pytest.raises(APIError) as exc:
        asyncio.run(
            supabase_auth.sign_in(
                "student@tum.de",
                "TestPassword123",
            )
        )

    assert exc.value.status_code == 502
    assert exc.value.code == ErrorCode.INVALID_AUTH_SERVICE_RESPONSE
    assert exc.value.detail == "Invalid authentication service response"


def test_non_json_auth_response(mock_supabase):
    mock_supabase(
        lambda request: httpx.Response(
            200,
            text="Invalid response",
        )
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(
            supabase_auth.sign_in(
                "student@tum.de",
                "TestPassword123",
            )
        )

    assert exc.value.status_code == 502
    assert exc.value.code == ErrorCode.INVALID_AUTH_SERVICE_RESPONSE
    assert exc.value.detail == "Invalid authentication service response"


def test_refresh_session_success(monkeypatch):
    async def mock_auth_request(method, endpoint, **kwargs):
        assert method == "POST"
        assert endpoint == "token"
        assert kwargs["params"] == {"grant_type": "refresh_token"}
        assert kwargs["json"] == {"refresh_token": "old-refresh-token"}

        return httpx.Response(
            200,
            json={
                "access_token": "new-access-token",
                "refresh_token": "new-refresh-token",
                "expires_in": 3600,
                "token_type": "bearer",
                "user": {
                    "id": str(uuid4()),
                    "email": "student@tum.de",
                },
            },
        )

    monkeypatch.setattr(supabase_auth, "auth_request", mock_auth_request)

    result = asyncio.run(supabase_auth.refresh_session("old-refresh-token"))

    assert result.access_token == "new-access-token"
    assert result.refresh_token == "new-refresh-token"
    assert result.expires_in == 3600
    assert result.token_type == "bearer"


@pytest.mark.parametrize("status_code", [400, 401, 403])
def test_refresh_session_invalid_token(monkeypatch, status_code):
    async def mock_auth_request(*args, **kwargs):
        return httpx.Response(
            status_code, json={"error_code": "refresh_token_not_found"}
        )

    monkeypatch.setattr(supabase_auth, "auth_request", mock_auth_request)

    with pytest.raises(APIError) as exc:
        asyncio.run(supabase_auth.refresh_session("invalid-token"))

    assert exc.value.status_code == 401
    assert exc.value.code == ErrorCode.INVALID_REFRESH_TOKEN
    assert exc.value.detail == "Invalid or expired refresh token"


def test_refresh_session_invalid_response(monkeypatch):
    async def mock_auth_request(*args, **kwargs):
        return httpx.Response(
            200,
            json={"access_token": "incomplete-response"},
        )

    monkeypatch.setattr(supabase_auth, "auth_request", mock_auth_request)

    with pytest.raises(APIError) as exc:
        asyncio.run(supabase_auth.refresh_session("test-refresh-token"))

    assert exc.value.status_code == 502
    assert exc.value.code == ErrorCode.INVALID_AUTH_SERVICE_RESPONSE
    assert exc.value.detail == "Invalid authentication service response"


def test_sign_out_success(monkeypatch):
    async def mock_auth_request(method, endpoint, **kwargs):
        assert method == "POST"
        assert endpoint == "logout"
        assert kwargs["access_token"] == "test-access-token"
        assert kwargs["params"] == {"scope": "local"}

        return httpx.Response(204)

    monkeypatch.setattr(supabase_auth, "auth_request", mock_auth_request)

    result = asyncio.run(supabase_auth.sign_out("test-access-token"))

    assert result is None


@pytest.mark.parametrize("status_code", [400, 401, 403])
def test_sign_out_invalid_token(monkeypatch, status_code):
    async def mock_auth_request(*args, **kwargs):
        return httpx.Response(status_code, json={"error_code": "bad_jwt"})

    monkeypatch.setattr(supabase_auth, "auth_request", mock_auth_request)

    with pytest.raises(APIError) as exc:
        asyncio.run(supabase_auth.sign_out("invalid-token"))

    assert exc.value.status_code == 401
    assert exc.value.code == ErrorCode.INVALID_ACCESS_TOKEN
    assert exc.value.detail == "Invalid or expired access token"


# Apply provider errors to the operation that received them. The same provider
# code can map to different public errors across operations.
@pytest.mark.parametrize(
    "operation,args,upstream_code,expected_code,expected_status,expected_detail",
    [
        (
            "signup",
            ("student@tum.de", "TestPassword123"),
            "weak_password",
            ErrorCode.REGISTRATION_FAILED,
            400,
            "Unable to create account",
        ),
        (
            "signup",
            ("student@tum.de", "TestPassword123"),
            "email_address_invalid",
            ErrorCode.REGISTRATION_FAILED,
            400,
            "Unable to create account",
        ),
        (
            "signup",
            ("student@tum.de", "TestPassword123"),
            "validation_failed",
            ErrorCode.REGISTRATION_FAILED,
            400,
            "Unable to create account",
        ),
        (
            "signup",
            ("student@tum.de", "TestPassword123"),
            "email_exists",
            ErrorCode.REGISTRATION_FAILED,
            400,
            "Unable to create account",
        ),
        (
            "signup",
            ("student@tum.de", "TestPassword123"),
            "user_already_exists",
            ErrorCode.REGISTRATION_FAILED,
            400,
            "Unable to create account",
        ),
        (
            "sign_in",
            ("student@tum.de", "TestPassword123"),
            "invalid_credentials",
            ErrorCode.INVALID_CREDENTIALS,
            401,
            "Invalid email or password",
        ),
        (
            "sign_in",
            ("student@tum.de", "TestPassword123"),
            "email_not_confirmed",
            ErrorCode.INVALID_CREDENTIALS,
            401,
            "Invalid email or password",
        ),
        (
            "sign_in",
            ("student@tum.de", "TestPassword123"),
            "user_not_found",
            ErrorCode.INVALID_CREDENTIALS,
            401,
            "Invalid email or password",
        ),
        (
            "sign_in",
            ("student@tum.de", "TestPassword123"),
            "user_banned",
            ErrorCode.INVALID_CREDENTIALS,
            401,
            "Invalid email or password",
        ),
        (
            "verify_email",
            ("student@tum.de", "123456"),
            "otp_expired",
            ErrorCode.INVALID_VERIFICATION_CODE,
            400,
            "Invalid or expired verification code",
        ),
        (
            "verify_email",
            ("student@tum.de", "123456"),
            "validation_failed",
            ErrorCode.INVALID_VERIFICATION_CODE,
            400,
            "Invalid or expired verification code",
        ),
        (
            "verify_email",
            ("student@tum.de", "123456"),
            "user_not_found",
            ErrorCode.INVALID_VERIFICATION_CODE,
            400,
            "Invalid or expired verification code",
        ),
        (
            "resend_verification",
            ("student@tum.de",),
            "validation_failed",
            ErrorCode.VERIFICATION_RESEND_FAILED,
            400,
            "Unable to resend verification code",
        ),
        (
            "resend_verification",
            ("student@tum.de",),
            "email_address_invalid",
            ErrorCode.VERIFICATION_RESEND_FAILED,
            400,
            "Unable to resend verification code",
        ),
        (
            "resend_verification",
            ("student@tum.de",),
            "user_not_found",
            ErrorCode.VERIFICATION_RESEND_FAILED,
            400,
            "Unable to resend verification code",
        ),
        (
            "refresh_session",
            ("test-token",),
            "refresh_token_not_found",
            ErrorCode.INVALID_REFRESH_TOKEN,
            401,
            "Invalid or expired refresh token",
        ),
        (
            "refresh_session",
            ("test-token",),
            "refresh_token_already_used",
            ErrorCode.INVALID_REFRESH_TOKEN,
            401,
            "Invalid or expired refresh token",
        ),
        (
            "refresh_session",
            ("test-token",),
            "session_expired",
            ErrorCode.INVALID_REFRESH_TOKEN,
            401,
            "Invalid or expired refresh token",
        ),
        (
            "refresh_session",
            ("test-token",),
            "session_not_found",
            ErrorCode.INVALID_REFRESH_TOKEN,
            401,
            "Invalid or expired refresh token",
        ),
        (
            "refresh_session",
            ("test-token",),
            "user_not_found",
            ErrorCode.INVALID_REFRESH_TOKEN,
            401,
            "Invalid or expired refresh token",
        ),
        (
            "get_current_auth_user",
            ("test-token",),
            "bad_jwt",
            ErrorCode.INVALID_ACCESS_TOKEN,
            401,
            "Invalid or expired access token",
        ),
        (
            "get_current_auth_user",
            ("test-token",),
            "session_expired",
            ErrorCode.INVALID_ACCESS_TOKEN,
            401,
            "Invalid or expired access token",
        ),
        (
            "get_current_auth_user",
            ("test-token",),
            "session_not_found",
            ErrorCode.INVALID_ACCESS_TOKEN,
            401,
            "Invalid or expired access token",
        ),
        (
            "get_current_auth_user",
            ("test-token",),
            "user_not_found",
            ErrorCode.INVALID_ACCESS_TOKEN,
            401,
            "Invalid or expired access token",
        ),
        (
            "sign_out",
            ("test-token",),
            "bad_jwt",
            ErrorCode.INVALID_ACCESS_TOKEN,
            401,
            "Invalid or expired access token",
        ),
        (
            "sign_out",
            ("test-token",),
            "session_expired",
            ErrorCode.INVALID_ACCESS_TOKEN,
            401,
            "Invalid or expired access token",
        ),
        (
            "sign_out",
            ("test-token",),
            "session_not_found",
            ErrorCode.INVALID_ACCESS_TOKEN,
            401,
            "Invalid or expired access token",
        ),
        (
            "sign_out",
            ("test-token",),
            "user_not_found",
            ErrorCode.INVALID_ACCESS_TOKEN,
            401,
            "Invalid or expired access token",
        ),
    ],
)
def test_endpoint_error_mapping(
    mock_supabase,
    operation,
    args,
    upstream_code,
    expected_code,
    expected_status,
    expected_detail,
):
    mock_supabase(
        lambda request: httpx.Response(
            400,
            json={
                "code": 400,
                "error_code": upstream_code,
                "msg": "private upstream message",
            },
        )
    )
    with pytest.raises(APIError) as exc:
        asyncio.run(getattr(supabase_auth, operation)(*args))
    assert exc.value.code == expected_code
    assert exc.value.status_code == expected_status
    assert exc.value.detail == expected_detail


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(400, json={"code": "refresh_token_not_found"}),
        httpx.Response(400, headers={"x-sb-error-code": "refresh_token_not_found"}),
        httpx.Response(
            400,
            headers={"x-sb-error-code": "refresh_token_not_found"},
            json={"code": 400, "error_code": "refresh_token_not_found"},
        ),
        httpx.Response(
            400,
            headers={"x-sb-error-code": ""},
            json={"error_code": "refresh_token_not_found"},
        ),
        httpx.Response(
            400,
            headers=[
                ("x-sb-error-code", ""),
                ("x-sb-error-code", "refresh_token_not_found"),
            ],
        ),
    ],
)
def test_refresh_error_formats(mock_supabase, response):
    mock_supabase(lambda request: response)
    with pytest.raises(APIError) as exc:
        asyncio.run(supabase_auth.refresh_session("test-token"))
    assert exc.value.code == ErrorCode.INVALID_REFRESH_TOKEN
    assert exc.value.status_code == 401
    assert exc.value.detail == "Invalid or expired refresh token"


# Ambiguous provider failures should remain invalid service responses. Only
# recognized credential errors justify treating a refresh token as invalid.
@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(400),
        httpx.Response(401),
        httpx.Response(403),
        httpx.Response(404),
        httpx.Response(400, text="not JSON"),
        httpx.Response(400, json=[]),
        httpx.Response(400, json="bad_jwt"),
        httpx.Response(400, json={"code": 400}),
        httpx.Response(400, json={"error_code": []}),
        httpx.Response(400, json={"error_code": "unknown"}),
        httpx.Response(400, json={"error_code": "bad_jwt"}),
        httpx.Response(400, headers={"x-sb-error-code": ""}),
        httpx.Response(
            400, json={"error_code": "refresh_token_not_found", "code": "conflict"}
        ),
        httpx.Response(
            400,
            headers={"x-sb-error-code": "refresh_token_not_found"},
            json={"error_code": "conflict"},
        ),
        httpx.Response(
            400,
            headers=[
                ("x-sb-error-code", "refresh_token_not_found"),
                ("x-sb-error-code", "conflict"),
            ],
        ),
    ],
)
def test_ambiguous_refresh_failure(mock_supabase, response):
    mock_supabase(lambda request: response)
    with pytest.raises(APIError) as exc:
        asyncio.run(supabase_auth.refresh_session("test-token"))
    assert exc.value.code == ErrorCode.INVALID_AUTH_SERVICE_RESPONSE
    assert exc.value.status_code == 502
    assert exc.value.detail == "Invalid authentication service response"


# Exercise temporary provider failures with contradictory payload codes to
# check that the HTTP status can take precedence.
@pytest.mark.parametrize(
    "status,upstream_code",
    [
        (409, "conflict"),
        (408, "request_timeout"),
        (500, "refresh_token_not_found"),
        (503, "over_request_rate_limit"),
    ],
)
def test_temporary_refresh_failure(mock_supabase, status, upstream_code):
    mock_supabase(
        lambda request: httpx.Response(status, json={"error_code": upstream_code})
    )
    with pytest.raises(APIError) as exc:
        asyncio.run(supabase_auth.refresh_session("test-token"))
    assert exc.value.code == ErrorCode.AUTH_SERVICE_UNAVAILABLE
    assert exc.value.status_code == 503
    assert exc.value.detail == "Authentication service unavailable"


# Cross provider rate-limit signals with header shapes. Preserve one
# nonnegative integer delay, including zero, and omit ambiguous or unsupported
# values.
@pytest.mark.parametrize(
    "status,upstream_code",
    [
        (429, "refresh_token_not_found"),
        (400, "over_request_rate_limit"),
        (400, "over_email_send_rate_limit"),
    ],
)
@pytest.mark.parametrize(
    "headers,expected",
    [
        ({"Retry-After": "60"}, {"Retry-After": "60"}),
        ({"Retry-After": "0"}, {"Retry-After": "0"}),
        ({"Retry-After": "-1"}, None),
        ({"Retry-After": "1.5"}, None),
        ({"Retry-After": "invalid"}, None),
        ({"Retry-After": ""}, None),
        ({"Retry-After": "Wed, 21 Oct 2015 07:28:00 GMT"}, None),
        ([("Retry-After", "60"), ("Retry-After", "120")], None),
        ({}, None),
    ],
)
def test_rate_limit_retry_after(
    mock_supabase, status, upstream_code, headers, expected
):
    mock_supabase(
        lambda request: httpx.Response(
            status, headers=headers, json={"error_code": upstream_code}
        )
    )
    with pytest.raises(APIError) as exc:
        asyncio.run(supabase_auth.refresh_session("test-token"))
    assert exc.value.code == ErrorCode.AUTH_RATE_LIMITED
    assert exc.value.status_code == 429
    assert exc.value.detail == "Too many authentication requests"
    assert exc.value.headers == expected


# Return redirect responses for every adapter operation to exercise rejection
# independently of the provider endpoint.
@pytest.mark.parametrize(
    "operation,args",
    [
        ("signup", ("student@tum.de", "TestPassword123")),
        ("sign_in", ("student@tum.de", "TestPassword123")),
        ("verify_email", ("student@tum.de", "123456")),
        ("resend_verification", ("student@tum.de",)),
        ("refresh_session", ("test-token",)),
        ("get_current_auth_user", ("test-token",)),
        ("sign_out", ("test-token",)),
    ],
)
@pytest.mark.parametrize("status", [302, 307])
def test_unexpected_redirect(mock_supabase, operation, args, status):
    mock_supabase(
        lambda request: httpx.Response(
            status, headers={"Location": "https://example.com"}
        )
    )
    with pytest.raises(APIError) as exc:
        asyncio.run(getattr(supabase_auth, operation)(*args))
    assert exc.value.code == ErrorCode.INVALID_AUTH_SERVICE_RESPONSE
    assert exc.value.status_code == 502
    assert exc.value.detail == "Invalid authentication service response"


@pytest.mark.parametrize(
    "headers,payload",
    [
        (
            {},
            {"error_code": "validation_failed"},
        ),
        (
            {"x-sb-error-code": "validation_failed"},
            {
                "code": 400,
                "error_code": "validation_failed",
                "msg": "Refresh token is not valid",
            },
        ),
    ],
)
def test_refresh_session_validation_failed(mock_supabase, headers, payload):
    mock_supabase(
        lambda request: httpx.Response(
            400,
            headers=headers,
            json=payload,
        )
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(supabase_auth.refresh_session("invalid-refresh-token"))

    assert exc.value.status_code == 401
    assert exc.value.code == ErrorCode.INVALID_REFRESH_TOKEN
    assert exc.value.detail == "Invalid or expired refresh token"


# Use conflicting header and body codes and a server error status to pin which
# provider signal controls refresh error translation.
@pytest.mark.parametrize(
    "status,headers,expected_code,expected_status,expected_detail",
    [
        (
            400,
            {"x-sb-error-code": "conflict"},
            ErrorCode.INVALID_AUTH_SERVICE_RESPONSE,
            502,
            "Invalid authentication service response",
        ),
        (
            500,
            {"x-sb-error-code": "validation_failed"},
            ErrorCode.AUTH_SERVICE_UNAVAILABLE,
            503,
            "Authentication service unavailable",
        ),
    ],
)
def test_refresh_validation_failed_error_precedence(
    mock_supabase,
    status,
    headers,
    expected_code,
    expected_status,
    expected_detail,
):
    mock_supabase(
        lambda request: httpx.Response(
            status,
            headers=headers,
            json={"error_code": "validation_failed"},
        )
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(supabase_auth.refresh_session("invalid-refresh-token"))

    assert exc.value.status_code == expected_status
    assert exc.value.code == expected_code
    assert exc.value.detail == expected_detail


@pytest.mark.parametrize(
    "operation,args",
    [
        (
            "sign_in",
            ("student@tum.de", "TestPassword123"),
        ),
        (
            "get_current_auth_user",
            ("test-token",),
        ),
    ],
)
def test_validation_failed_remains_unrecognized_for_other_operations(
    mock_supabase,
    operation,
    args,
):
    mock_supabase(
        lambda request: httpx.Response(
            400,
            headers={"x-sb-error-code": "validation_failed"},
            json={
                "code": 400,
                "error_code": "validation_failed",
                "msg": "Upstream validation failed",
            },
        )
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(getattr(supabase_auth, operation)(*args))

    assert exc.value.status_code == 502
    assert exc.value.code == ErrorCode.INVALID_AUTH_SERVICE_RESPONSE
    assert exc.value.detail == "Invalid authentication service response"
