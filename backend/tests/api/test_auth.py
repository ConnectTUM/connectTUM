"""Exercise the authentication HTTP contract with a simulated request session.

Registration, verification, resend and login check delegation, status and
safe validation errors. Login and verification issue the refresh cookie.
Refresh rotates or clears it according to the outcome, and logout clears it
even on selected failures. Cookie jar, Origin and OpenAPI checks describe
the server and test client contracts. The current-user cases exercise bearer
parsing and local account checks using a patched Supabase identity lookup.
Stubbed services do not establish provider token validity or revocation.
"""

from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from unittest.mock import AsyncMock, MagicMock, call
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import auth as core_auth
from app.core.config import settings
from app.core.cookies import REFRESH_COOKIE_NAME
from app.core.errors import APIError, ErrorCode
from app.db.session import get_db
from app.enums.user import UserRole, UserStatus
from app.main import app
from app.models.user import User
from app.schemas.auth import AuthSession
from app.schemas.supabase_auth import SupabaseUser
from app.services import auth

TRUSTED_ORIGIN = "http://localhost:4200"


@pytest.fixture
def session():
    """Provide a fresh request-session double for each test."""
    return MagicMock(spec=AsyncSession)


@pytest.fixture
def client(session, monkeypatch):
    """Exercise the main app with a trusted Origin by default.

    The function-scoped client removes the request override after lifespan
    exits. Pytest restores patched settings. The worker uses its own
    session factory when enabled.
    """
    monkeypatch.setattr(settings, "frontend_url", TRUSTED_ORIGIN)
    monkeypatch.setattr(settings, "refresh_cookie_secure", True)
    monkeypatch.setattr(
        settings,
        "refresh_cookie_max_age_seconds",
        2_592_000,
    )

    async def override_get_db():
        yield session

    app.dependency_overrides[get_db] = override_get_db

    try:
        with TestClient(
            app,
            headers={"Origin": TRUSTED_ORIGIN},
        ) as test_client:
            yield test_client
    finally:
        app.dependency_overrides.pop(get_db, None)


@pytest.fixture
def registration_data():
    return {
        "email": "student@tum.de",
        "first_name": "Test",
        "last_name": "Student",
        "password": "TestPassword123",
    }


@pytest.fixture
def login_data():
    return {
        "email": "student@tum.de",
        "password": "TestPassword123",
    }


@pytest.fixture
def verification_data():
    return {
        "email": "student@tum.de",
        "code": "123456",
    }


@pytest.fixture
def auth_session():
    return AuthSession(
        access_token="test-access-token",
        refresh_token="test-refresh-token",
        expires_in=3600,
        token_type="bearer",
    )


@pytest.fixture
def verification_response():
    return {
        "detail": "Verification code sent if the account is available",
        "expires_in_seconds": settings.otp_expiration_seconds,
    }


def test_register(client, registration_data, verification_response, monkeypatch):
    register = AsyncMock(return_value=verification_response)
    monkeypatch.setattr(auth, "register", register)

    response = client.post(
        "/api/v1/auth/register",
        json=registration_data,
    )

    assert response.status_code == 202
    assert response.json() == verification_response

    register.assert_awaited_once()


# Mutate a single field of the valid request and verify the service is never
# called.
@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("email", "student@gmail.com"),
        ("email", "invalid-email"),
        ("password", "short"),
        ("first_name", ""),
        ("last_name", "   "),
    ],
)
def test_invalid_registration(client, registration_data, monkeypatch, field, value):
    register = AsyncMock()
    monkeypatch.setattr(auth, "register", register)

    registration_data[field] = value

    response = client.post(
        "/api/v1/auth/register",
        json=registration_data,
    )

    assert response.status_code == 422
    register.assert_not_awaited()


@pytest.mark.parametrize(
    "field",
    ["email", "first_name", "last_name", "password"],
)
def test_registration_missing_field(client, registration_data, monkeypatch, field):
    register = AsyncMock()
    monkeypatch.setattr(auth, "register", register)

    del registration_data[field]

    response = client.post(
        "/api/v1/auth/register",
        json=registration_data,
    )

    assert response.status_code == 422
    register.assert_not_awaited()


def test_registration_service_failure(client, registration_data, monkeypatch):
    monkeypatch.setattr(
        auth,
        "register",
        AsyncMock(side_effect=APIError(ErrorCode.REGISTRATION_FAILED)),
    )

    response = client.post(
        "/api/v1/auth/register",
        json=registration_data,
    )

    assert response.status_code == 400
    assert response.json() == {
        "code": "REGISTRATION_FAILED",
        "detail": "Unable to create account",
    }


def test_verify_email(client, verification_data, auth_session, monkeypatch):
    verify = AsyncMock(return_value=auth_session)
    monkeypatch.setattr(auth, "verify_email", verify)

    response = client.post(
        "/api/v1/auth/verify-email",
        json=verification_data,
    )

    assert response.status_code == 200
    assert response.json() == {
        "access_token": auth_session.access_token,
        "expires_in": auth_session.expires_in,
        "token_type": auth_session.token_type,
    }

    verify.assert_awaited_once()


@pytest.mark.parametrize("code", ["", "12345", "1234567"])
def test_invalid_verification_code_length(client, verification_data, monkeypatch, code):
    verify = AsyncMock()
    monkeypatch.setattr(auth, "verify_email", verify)

    verification_data["code"] = code

    response = client.post(
        "/api/v1/auth/verify-email",
        json=verification_data,
    )

    assert response.status_code == 422
    verify.assert_not_awaited()


def test_rejected_verification_code(client, verification_data, monkeypatch):
    monkeypatch.setattr(
        auth,
        "verify_email",
        AsyncMock(side_effect=APIError(ErrorCode.INVALID_VERIFICATION_CODE)),
    )

    response = client.post(
        "/api/v1/auth/verify-email",
        json=verification_data,
    )

    assert response.status_code == 400
    assert response.json() == {
        "code": "INVALID_VERIFICATION_CODE",
        "detail": "Invalid or expired verification code",
    }


def test_resend_code(client, verification_response, monkeypatch):
    resend = AsyncMock(return_value=verification_response)
    monkeypatch.setattr(auth, "resend_code", resend)

    response = client.post(
        "/api/v1/auth/resend-code",
        json={"email": "student@tum.de"},
    )

    assert response.status_code == 202
    assert response.json() == verification_response

    resend.assert_awaited_once()


def test_resend_non_tum_email(client, monkeypatch):
    resend = AsyncMock()
    monkeypatch.setattr(auth, "resend_code", resend)

    response = client.post(
        "/api/v1/auth/resend-code",
        json={"email": "student@gmail.com"},
    )

    assert response.status_code == 422
    resend.assert_not_awaited()


def test_login(client, login_data, auth_session, monkeypatch):
    login = AsyncMock(return_value=auth_session)
    monkeypatch.setattr(auth, "login", login)

    response = client.post(
        "/api/v1/auth/login",
        json=login_data,
    )

    assert response.status_code == 200
    assert response.json() == {
        "access_token": auth_session.access_token,
        "expires_in": auth_session.expires_in,
        "token_type": auth_session.token_type,
    }

    login.assert_awaited_once()


def test_login_invalid_credentials(client, login_data, monkeypatch):
    monkeypatch.setattr(
        auth,
        "login",
        AsyncMock(side_effect=APIError(ErrorCode.INVALID_CREDENTIALS)),
    )

    response = client.post(
        "/api/v1/auth/login",
        json=login_data,
    )

    assert response.status_code == 401
    assert response.json() == {
        "code": "INVALID_CREDENTIALS",
        "detail": "Invalid email or password",
    }


@pytest.mark.parametrize(
    ("code", "detail"),
    [
        (ErrorCode.ACCOUNT_BANNED, "Account is banned"),
        (ErrorCode.ACCOUNT_SUSPENDED, "Account is suspended"),
    ],
)
def test_login_restricted_account(client, login_data, monkeypatch, code, detail):
    monkeypatch.setattr(
        auth,
        "login",
        AsyncMock(side_effect=APIError(code)),
    )

    response = client.post(
        "/api/v1/auth/login",
        json=login_data,
    )

    assert response.status_code == 403
    assert response.json() == {"code": code.value, "detail": detail}


def test_login_non_tum_email(client, login_data, monkeypatch):
    login = AsyncMock()
    monkeypatch.setattr(auth, "login", login)

    login_data["email"] = "student@gmail.com"

    response = client.post(
        "/api/v1/auth/login",
        json=login_data,
    )

    assert response.status_code == 422
    login.assert_not_awaited()


@pytest.mark.parametrize("field", ["email", "password"])
def test_login_missing_field(client, login_data, monkeypatch, field):
    login = AsyncMock()
    monkeypatch.setattr(auth, "login", login)

    del login_data[field]

    response = client.post(
        "/api/v1/auth/login",
        json=login_data,
    )

    assert response.status_code == 422
    login.assert_not_awaited()


@pytest.mark.parametrize(
    ("status_code", "code", "detail"),
    [
        (429, ErrorCode.AUTH_RATE_LIMITED, "Too many authentication requests"),
        (
            502,
            ErrorCode.INVALID_AUTH_SERVICE_RESPONSE,
            "Invalid authentication service response",
        ),
        (503, ErrorCode.AUTH_SERVICE_UNAVAILABLE, "Authentication service unavailable"),
    ],
)
def test_login_upstream_failure(
    client, login_data, monkeypatch, status_code, code, detail
):
    monkeypatch.setattr(
        auth,
        "login",
        AsyncMock(side_effect=APIError(code)),
    )

    response = client.post(
        "/api/v1/auth/login",
        json=login_data,
    )

    assert response.status_code == status_code
    assert response.json() == {"code": code.value, "detail": detail}


@pytest.mark.parametrize(
    "code",
    ["abcdef", "12345a", "１２３４５６"],
)
def test_non_numeric_verification_code(client, verification_data, monkeypatch, code):
    verify = AsyncMock()
    monkeypatch.setattr(auth, "verify_email", verify)

    verification_data["code"] = code

    response = client.post(
        "/api/v1/auth/verify-email",
        json=verification_data,
    )

    assert response.status_code == 422
    verify.assert_not_awaited()


def test_refresh_success(client, session, monkeypatch):
    refresh = AsyncMock(
        return_value=AuthSession(
            access_token="new-access-token",
            refresh_token="new-refresh-token",
            expires_in=3600,
        )
    )

    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(
        REFRESH_COOKIE_NAME,
        "old-refresh-token",
    )

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 200
    assert response.json() == {
        "access_token": "new-access-token",
        "expires_in": 3600,
        "token_type": "bearer",
    }

    refresh.assert_awaited_once_with(
        session,
        "old-refresh-token",
    )


def test_refresh_missing_cookie(client, monkeypatch):
    refresh = AsyncMock()
    monkeypatch.setattr(auth, "refresh", refresh)

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 401
    assert response.json() == {
        "code": "MISSING_REFRESH_TOKEN",
        "detail": "Missing refresh token",
    }
    assert "set-cookie" not in response.headers

    refresh.assert_not_awaited()


def test_refresh_empty_cookie(client, monkeypatch):
    refresh = AsyncMock()
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(REFRESH_COOKIE_NAME, "")

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 401
    assert response.json() == {
        "code": "MISSING_REFRESH_TOKEN",
        "detail": "Missing refresh token",
    }

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    assert REFRESH_COOKIE_NAME in cookies
    assert cookies[REFRESH_COOKIE_NAME].value == ""
    assert cookies[REFRESH_COOKIE_NAME]["max-age"] == "0"

    refresh.assert_not_awaited()


def test_refresh_invalid_token(client, session, monkeypatch):
    refresh = AsyncMock(side_effect=APIError(ErrorCode.INVALID_REFRESH_TOKEN))

    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(
        REFRESH_COOKIE_NAME,
        "invalid-token",
    )

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 401
    assert response.json() == {
        "code": "INVALID_REFRESH_TOKEN",
        "detail": "Invalid or expired refresh token",
    }

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    assert REFRESH_COOKIE_NAME in cookies
    assert cookies[REFRESH_COOKIE_NAME].value == ""
    assert cookies[REFRESH_COOKIE_NAME]["max-age"] == "0"

    refresh.assert_awaited_once_with(
        session,
        "invalid-token",
    )


@pytest.mark.parametrize(
    ("code", "detail"),
    [
        (ErrorCode.ACCOUNT_BANNED, "Account is banned"),
        (ErrorCode.ACCOUNT_SUSPENDED, "Account is suspended"),
        (
            ErrorCode.ACCOUNT_VERIFICATION_REQUIRED,
            "Complete account verification before continuing",
        ),
    ],
)
def test_refresh_restricted_account(
    client,
    session,
    monkeypatch,
    code,
    detail,
):
    refresh = AsyncMock(side_effect=APIError(code))

    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(
        REFRESH_COOKIE_NAME,
        "test-token",
    )

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 403
    assert response.json() == {"code": code.value, "detail": detail}

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    assert REFRESH_COOKIE_NAME in cookies
    assert cookies[REFRESH_COOKIE_NAME].value == ""
    assert cookies[REFRESH_COOKIE_NAME]["max-age"] == "0"

    refresh.assert_awaited_once_with(
        session,
        "test-token",
    )


def test_logout_success(client, monkeypatch):
    logout = AsyncMock(return_value=None)
    monkeypatch.setattr(auth, "logout", logout)

    client.cookies.set(
        REFRESH_COOKIE_NAME,
        "test-refresh-token",
    )

    response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": "Bearer test-access-token"},
    )

    assert response.status_code == 204
    assert response.content == b""
    assert response.headers["cache-control"] == "no-store"

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    assert REFRESH_COOKIE_NAME in cookies
    assert cookies[REFRESH_COOKIE_NAME].value == ""
    assert cookies[REFRESH_COOKIE_NAME]["max-age"] == "0"

    logout.assert_awaited_once_with("test-access-token")


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Authorization": "Basic test-token"},
        {"Authorization": "Bearer"},
    ],
)
def test_logout_missing_or_invalid_header(
    client,
    monkeypatch,
    headers,
):
    logout = AsyncMock()
    monkeypatch.setattr(auth, "logout", logout)

    client.cookies.set(
        REFRESH_COOKIE_NAME,
        "test-refresh-token",
    )

    response = client.post(
        "/api/v1/auth/logout",
        headers=headers,
    )

    assert response.status_code == 204
    assert response.content == b""
    assert response.headers["cache-control"] == "no-store"

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    assert REFRESH_COOKIE_NAME in cookies
    assert cookies[REFRESH_COOKIE_NAME].value == ""
    assert cookies[REFRESH_COOKIE_NAME]["max-age"] == "0"

    logout.assert_not_awaited()


def test_logout_invalid_token(client, monkeypatch):
    logout = AsyncMock(side_effect=APIError(ErrorCode.INVALID_ACCESS_TOKEN))
    monkeypatch.setattr(auth, "logout", logout)

    client.cookies.set(
        REFRESH_COOKIE_NAME,
        "test-refresh-token",
    )

    response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": "Bearer invalid-token"},
    )

    assert response.status_code == 204
    assert response.content == b""
    assert response.headers["cache-control"] == "no-store"

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    assert REFRESH_COOKIE_NAME in cookies
    assert cookies[REFRESH_COOKIE_NAME].value == ""
    assert cookies[REFRESH_COOKIE_NAME]["max-age"] == "0"

    logout.assert_awaited_once_with("invalid-token")


@pytest.fixture(params=["login", "verify-email"])
def session_endpoint(request, login_data, verification_data):
    """Pair each cookie-issuing route with its service and payload."""
    if request.param == "login":
        return (
            "/api/v1/auth/login",
            "login",
            login_data,
        )

    return (
        "/api/v1/auth/verify-email",
        "verify_email",
        verification_data,
    )


def test_authentication_sets_refresh_cookie(
    client,
    session_endpoint,
    auth_session,
    monkeypatch,
):
    path, service_name, payload = session_endpoint

    service = AsyncMock(return_value=auth_session)
    monkeypatch.setattr(auth, service_name, service)

    response = client.post(path, json=payload)

    assert response.status_code == 200

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    assert REFRESH_COOKIE_NAME in cookies

    cookie = cookies[REFRESH_COOKIE_NAME]

    assert cookie.value == auth_session.refresh_token
    assert cookie["httponly"] is True
    assert cookie["secure"] is True
    assert cookie["samesite"] == "strict"
    assert cookie["path"] == "/api/v1/auth"
    assert cookie["max-age"] == "2592000"
    assert not cookie["domain"]

    service.assert_awaited_once()


def test_authentication_does_not_expose_refresh_token(
    client,
    session_endpoint,
    auth_session,
    monkeypatch,
):
    path, service_name, payload = session_endpoint

    service = AsyncMock(return_value=auth_session)
    monkeypatch.setattr(auth, service_name, service)

    response = client.post(path, json=payload)

    assert response.status_code == 200
    assert "refresh_token" not in response.json()
    assert auth_session.refresh_token not in response.text


def test_authentication_response_is_not_cacheable(
    client,
    session_endpoint,
    auth_session,
    monkeypatch,
):
    path, service_name, payload = session_endpoint

    service = AsyncMock(return_value=auth_session)
    monkeypatch.setattr(auth, service_name, service)

    response = client.post(path, json=payload)

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"


def test_authentication_rejects_missing_origin(
    client,
    session_endpoint,
    monkeypatch,
):
    path, service_name, payload = session_endpoint

    service = AsyncMock()
    monkeypatch.setattr(auth, service_name, service)

    client.headers.pop("Origin", None)

    response = client.post(path, json=payload)

    assert response.status_code == 403
    assert response.json() == {
        "code": "UNTRUSTED_ORIGIN",
        "detail": "Untrusted request origin",
    }
    assert "set-cookie" not in response.headers

    service.assert_not_awaited()


@pytest.mark.parametrize(
    "origin",
    [
        "https://malicious.example.com",
        "null",
        "http://localhost:8000",
    ],
)
def test_authentication_rejects_untrusted_origin(
    client,
    session_endpoint,
    monkeypatch,
    origin,
):
    path, service_name, payload = session_endpoint

    service = AsyncMock()
    monkeypatch.setattr(auth, service_name, service)

    response = client.post(
        path,
        json=payload,
        headers={"Origin": origin},
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "UNTRUSTED_ORIGIN",
        "detail": "Untrusted request origin",
    }
    assert "set-cookie" not in response.headers

    service.assert_not_awaited()


def test_failed_authentication_does_not_set_refresh_cookie(
    client,
    session_endpoint,
    monkeypatch,
):
    path, service_name, payload = session_endpoint

    if service_name == "login":
        code = ErrorCode.INVALID_CREDENTIALS
        expected_status = 401
        expected_detail = "Invalid email or password"
    else:
        code = ErrorCode.INVALID_VERIFICATION_CODE
        expected_status = 400
        expected_detail = "Invalid or expired verification code"

    service = AsyncMock(side_effect=APIError(code))
    monkeypatch.setattr(auth, service_name, service)

    response = client.post(path, json=payload)

    assert response.status_code == expected_status
    assert response.json() == {
        "code": code.value,
        "detail": expected_detail,
    }
    assert "set-cookie" not in response.headers

    service.assert_awaited_once()


def test_authentication_cookie_supports_local_development(
    client,
    session_endpoint,
    auth_session,
    monkeypatch,
):
    monkeypatch.setattr(settings, "refresh_cookie_secure", False)

    path, service_name, payload = session_endpoint

    service = AsyncMock(return_value=auth_session)
    monkeypatch.setattr(auth, service_name, service)

    response = client.post(path, json=payload)

    assert response.status_code == 200

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    cookie = cookies[REFRESH_COOKIE_NAME]

    assert not cookie["secure"]
    assert cookie["httponly"] is True
    assert cookie["samesite"] == "strict"


def test_refresh_rotates_cookie(client, auth_session, monkeypatch):
    refresh = AsyncMock(return_value=auth_session)
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(
        REFRESH_COOKIE_NAME,
        "old-refresh-token",
    )

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 200

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    assert REFRESH_COOKIE_NAME in cookies

    cookie = cookies[REFRESH_COOKIE_NAME]

    assert cookie.value == auth_session.refresh_token
    assert cookie.value != "old-refresh-token"
    assert cookie["httponly"] is True
    assert cookie["secure"] is True
    assert cookie["samesite"] == "strict"
    assert cookie["path"] == "/api/v1/auth"
    assert cookie["max-age"] == "2592000"
    assert not cookie["domain"]


def test_refresh_does_not_expose_refresh_token(
    client,
    auth_session,
    monkeypatch,
):
    refresh = AsyncMock(return_value=auth_session)
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(REFRESH_COOKIE_NAME, "old-refresh-token")

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 200
    assert "refresh_token" not in response.json()
    assert auth_session.refresh_token not in response.text


def test_refresh_response_is_not_cacheable(
    client,
    auth_session,
    monkeypatch,
):
    refresh = AsyncMock(return_value=auth_session)
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(REFRESH_COOKIE_NAME, "old-refresh-token")

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"


def test_refresh_missing_cookie_response_is_not_cacheable(
    client,
    monkeypatch,
):
    refresh = AsyncMock()
    monkeypatch.setattr(auth, "refresh", refresh)

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 401
    assert response.headers["cache-control"] == "no-store"

    refresh.assert_not_awaited()


def test_refresh_rejects_missing_origin(client, monkeypatch):
    refresh = AsyncMock()
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")
    client.headers.pop("Origin", None)

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 403
    assert response.json() == {
        "code": "UNTRUSTED_ORIGIN",
        "detail": "Untrusted request origin",
    }
    assert "set-cookie" not in response.headers

    refresh.assert_not_awaited()


@pytest.mark.parametrize(
    "origin",
    [
        "https://malicious.example.com",
        "null",
        "http://localhost:8000",
    ],
)
def test_refresh_rejects_untrusted_origin(
    client,
    monkeypatch,
    origin,
):
    refresh = AsyncMock()
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")

    response = client.post(
        "/api/v1/auth/refresh",
        headers={"Origin": origin},
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "UNTRUSTED_ORIGIN",
        "detail": "Untrusted request origin",
    }
    assert "set-cookie" not in response.headers

    refresh.assert_not_awaited()


# Temporary and invalid upstream responses leave the client able to retry with
# its current cookie. Credential rejection has separate deletion cases.
@pytest.mark.parametrize(
    ("status_code", "code", "detail"),
    [
        (429, ErrorCode.AUTH_RATE_LIMITED, "Too many authentication requests"),
        (
            502,
            ErrorCode.INVALID_AUTH_SERVICE_RESPONSE,
            "Invalid authentication service response",
        ),
        (503, ErrorCode.AUTH_SERVICE_UNAVAILABLE, "Authentication service unavailable"),
    ],
)
def test_refresh_preserves_cookie_on_service_failure(
    client,
    session,
    monkeypatch,
    status_code,
    code,
    detail,
):
    refresh = AsyncMock(side_effect=APIError(code))
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == status_code
    assert response.json() == {"code": code.value, "detail": detail}
    assert response.headers["cache-control"] == "no-store"
    assert "set-cookie" not in response.headers

    refresh.assert_awaited_once_with(
        session,
        "test-refresh-token",
    )


def test_refresh_preserves_cookie_on_database_unavailability(
    client,
    session,
    monkeypatch,
):
    refresh = AsyncMock(
        side_effect=OperationalError(
            None,
            None,
            Exception("Database unavailable"),
        )
    )
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 503
    assert response.json() == {
        "code": "DATABASE_UNAVAILABLE",
        "detail": "Database temporarily unavailable",
    }
    assert "set-cookie" not in response.headers

    refresh.assert_awaited_once_with(
        session,
        "test-refresh-token",
    )


def test_refresh_preserves_cookie_on_database_error(
    client,
    session,
    monkeypatch,
):
    refresh = AsyncMock(side_effect=SQLAlchemyError("Database error"))
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 500
    assert response.json() == {
        "code": "DATABASE_ERROR",
        "detail": "An internal database error occurred",
    }
    assert "set-cookie" not in response.headers

    refresh.assert_awaited_once_with(
        session,
        "test-refresh-token",
    )


def test_refresh_does_not_accept_token_from_request_body(
    client,
    monkeypatch,
):
    refresh = AsyncMock()
    monkeypatch.setattr(auth, "refresh", refresh)

    response = client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": "body-refresh-token"},
    )

    assert response.status_code == 401
    assert response.json() == {
        "code": "MISSING_REFRESH_TOKEN",
        "detail": "Missing refresh token",
    }
    assert "set-cookie" not in response.headers

    refresh.assert_not_awaited()


def test_refresh_uses_cookie_instead_of_request_body(
    client,
    session,
    auth_session,
    monkeypatch,
):
    refresh = AsyncMock(return_value=auth_session)
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(
        REFRESH_COOKIE_NAME,
        "cookie-refresh-token",
    )

    response = client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": "body-refresh-token"},
    )

    assert response.status_code == 200

    refresh.assert_awaited_once_with(
        session,
        "cookie-refresh-token",
    )


# Pin the generated OpenAPI contract for cookie-only refresh. Other
# cases send a body to check that the runtime ignores it.
def test_refresh_openapi_contract_has_no_request_body(client):
    response = client.get("/openapi.json")

    assert response.status_code == 200

    operation = response.json()["paths"]["/api/v1/auth/refresh"]["post"]

    assert "requestBody" not in operation


@pytest.mark.parametrize(
    ("status_code", "code", "detail"),
    [
        (401, ErrorCode.INVALID_REFRESH_TOKEN, "Invalid or expired refresh token"),
        (403, ErrorCode.ACCOUNT_BANNED, "Account is banned"),
        (403, ErrorCode.ACCOUNT_SUSPENDED, "Account is suspended"),
        (
            403,
            ErrorCode.ACCOUNT_VERIFICATION_REQUIRED,
            "Complete account verification before continuing",
        ),
    ],
)
def test_refresh_cookie_deletion_preserves_security_attributes(
    client,
    monkeypatch,
    status_code,
    code,
    detail,
):
    refresh = AsyncMock(side_effect=APIError(code))
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == status_code
    assert response.json() == {"code": code.value, "detail": detail}
    assert response.headers["cache-control"] == "no-store"

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    assert REFRESH_COOKIE_NAME in cookies

    cookie = cookies[REFRESH_COOKIE_NAME]

    assert cookie.value == ""
    assert cookie["max-age"] == "0"
    assert cookie["path"] == "/api/v1/auth"
    assert cookie["httponly"] is True
    assert cookie["secure"] is True
    assert cookie["samesite"] == "strict"
    assert not cookie["domain"]


def test_refresh_cookie_supports_local_development(
    client,
    auth_session,
    monkeypatch,
):
    monkeypatch.setattr(
        settings,
        "refresh_cookie_secure",
        False,
    )

    refresh = AsyncMock(return_value=auth_session)
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(REFRESH_COOKIE_NAME, "old-refresh-token")

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 200

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    cookie = cookies[REFRESH_COOKIE_NAME]

    assert not cookie["secure"]
    assert cookie["httponly"] is True
    assert cookie["samesite"] == "strict"


# Use the same HTTP test client's cookie jar for two refreshes. The fake
# service exposes which token actually reaches the second call.
def test_refresh_uses_rotated_cookie_on_subsequent_request(
    client,
    session,
    monkeypatch,
):
    monkeypatch.setattr(
        settings,
        "refresh_cookie_secure",
        False,
    )

    refresh = AsyncMock(
        side_effect=[
            AuthSession(
                access_token="first-access-token",
                refresh_token="first-refresh-token",
                expires_in=3600,
            ),
            AuthSession(
                access_token="second-access-token",
                refresh_token="second-refresh-token",
                expires_in=3600,
            ),
        ]
    )
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(
        REFRESH_COOKIE_NAME,
        "initial-refresh-token",
        domain="testserver.local",
        path="/api/v1/auth",
    )

    first_response = client.post("/api/v1/auth/refresh")

    assert first_response.status_code == 200
    assert first_response.json()["access_token"] == "first-access-token"

    second_response = client.post("/api/v1/auth/refresh")

    assert second_response.status_code == 200
    assert second_response.json()["access_token"] == "second-access-token"

    assert refresh.await_count == 2

    assert refresh.await_args_list[0].args == (
        session,
        "initial-refresh-token",
    )
    assert refresh.await_args_list[1].args == (
        session,
        "first-refresh-token",
    )

    cookies = SimpleCookie()
    cookies.load(second_response.headers["set-cookie"])

    assert cookies[REFRESH_COOKIE_NAME].value == "second-refresh-token"


def test_logout_rejects_missing_origin(client, monkeypatch):
    logout = AsyncMock()
    monkeypatch.setattr(auth, "logout", logout)

    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")
    client.headers.pop("Origin", None)

    response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": "Bearer test-access-token"},
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "UNTRUSTED_ORIGIN",
        "detail": "Untrusted request origin",
    }
    assert "set-cookie" not in response.headers

    logout.assert_not_awaited()


@pytest.mark.parametrize(
    "origin",
    [
        "https://malicious.example.com",
        "null",
        "http://localhost:8000",
    ],
)
def test_logout_rejects_untrusted_origin(
    client,
    monkeypatch,
    origin,
):
    logout = AsyncMock()
    monkeypatch.setattr(auth, "logout", logout)

    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")

    response = client.post(
        "/api/v1/auth/logout",
        headers={
            "Origin": origin,
            "Authorization": "Bearer test-access-token",
        },
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "UNTRUSTED_ORIGIN",
        "detail": "Untrusted request origin",
    }
    assert "set-cookie" not in response.headers

    logout.assert_not_awaited()


def test_logout_cookie_deletion_preserves_security_attributes(
    client,
    monkeypatch,
):
    logout = AsyncMock(return_value=None)
    monkeypatch.setattr(auth, "logout", logout)

    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")

    response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": "Bearer test-access-token"},
    )

    assert response.status_code == 204

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    assert REFRESH_COOKIE_NAME in cookies

    cookie = cookies[REFRESH_COOKIE_NAME]

    assert cookie.value == ""
    assert cookie["max-age"] == "0"
    assert cookie["path"] == "/api/v1/auth"
    assert cookie["httponly"] is True
    assert cookie["secure"] is True
    assert cookie["samesite"] == "strict"
    assert not cookie["domain"]


def test_logout_cookie_supports_local_development(
    client,
    monkeypatch,
):
    monkeypatch.setattr(
        settings,
        "refresh_cookie_secure",
        False,
    )

    logout = AsyncMock(return_value=None)
    monkeypatch.setattr(auth, "logout", logout)

    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")

    response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": "Bearer test-access-token"},
    )

    assert response.status_code == 204

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    cookie = cookies[REFRESH_COOKIE_NAME]

    assert cookie.value == ""
    assert cookie["max-age"] == "0"
    assert cookie["path"] == "/api/v1/auth"
    assert not cookie["secure"]
    assert cookie["httponly"] is True
    assert cookie["samesite"] == "strict"


@pytest.mark.parametrize(
    ("status_code", "code", "detail"),
    [
        (429, ErrorCode.AUTH_RATE_LIMITED, "Too many authentication requests"),
        (
            502,
            ErrorCode.INVALID_AUTH_SERVICE_RESPONSE,
            "Invalid authentication service response",
        ),
        (503, ErrorCode.AUTH_SERVICE_UNAVAILABLE, "Authentication service unavailable"),
    ],
)
def test_logout_clears_cookie_on_service_failure(
    client,
    monkeypatch,
    status_code,
    code,
    detail,
):
    logout = AsyncMock(side_effect=APIError(code))
    monkeypatch.setattr(auth, "logout", logout)

    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")

    response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": "Bearer test-access-token"},
    )

    assert response.status_code == status_code
    assert response.json() == {"code": code.value, "detail": detail}
    assert response.headers["cache-control"] == "no-store"

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    assert REFRESH_COOKIE_NAME in cookies

    cookie = cookies[REFRESH_COOKIE_NAME]

    assert cookie.value == ""
    assert cookie["max-age"] == "0"
    assert cookie["path"] == "/api/v1/auth"
    assert cookie["httponly"] is True
    assert cookie["secure"] is True
    assert cookie["samesite"] == "strict"
    assert not cookie["domain"]

    logout.assert_awaited_once_with("test-access-token")


def test_logout_preserves_exception_headers(
    client,
    monkeypatch,
):
    logout = AsyncMock(
        side_effect=APIError(
            ErrorCode.AUTH_RATE_LIMITED,
            headers={"Retry-After": "60"},
        )
    )
    monkeypatch.setattr(auth, "logout", logout)

    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")

    response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": "Bearer test-access-token"},
    )

    assert response.status_code == 429
    assert response.json() == {
        "code": "AUTH_RATE_LIMITED",
        "detail": "Too many authentication requests",
    }
    assert response.headers["retry-after"] == "60"
    assert response.headers["cache-control"] == "no-store"

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    assert cookies[REFRESH_COOKIE_NAME]["max-age"] == "0"

    logout.assert_awaited_once_with("test-access-token")


def test_logout_without_access_or_refresh_token(
    client,
    monkeypatch,
):
    logout = AsyncMock()
    monkeypatch.setattr(auth, "logout", logout)

    response = client.post("/api/v1/auth/logout")

    assert response.status_code == 204
    assert response.content == b""
    assert response.headers["cache-control"] == "no-store"

    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    assert cookies[REFRESH_COOKIE_NAME].value == ""
    assert cookies[REFRESH_COOKIE_NAME]["max-age"] == "0"

    logout.assert_not_awaited()


def test_logout_is_idempotent(client, monkeypatch):
    logout = AsyncMock(return_value=None)
    monkeypatch.setattr(auth, "logout", logout)

    first_response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": "Bearer test-access-token"},
    )

    second_response = client.post("/api/v1/auth/logout")

    for response in (first_response, second_response):
        assert response.status_code == 204
        assert response.content == b""
        assert response.headers["cache-control"] == "no-store"

        cookies = SimpleCookie()
        cookies.load(response.headers["set-cookie"])

        assert cookies[REFRESH_COOKIE_NAME]["max-age"] == "0"

    logout.assert_awaited_once_with("test-access-token")


@pytest.mark.parametrize("with_access_token", [True, False])
def test_logout_removes_refresh_cookie_from_client(
    client,
    monkeypatch,
    with_access_token,
):
    monkeypatch.setattr(
        settings,
        "refresh_cookie_secure",
        False,
    )

    logout = AsyncMock(return_value=None)
    monkeypatch.setattr(auth, "logout", logout)

    client.cookies.set(
        REFRESH_COOKIE_NAME,
        "test-refresh-token",
        domain="testserver.local",
        path="/api/v1/auth",
    )

    assert client.cookies.get(REFRESH_COOKIE_NAME) == "test-refresh-token"

    headers = {"Authorization": "Bearer test-access-token"} if with_access_token else {}

    response = client.post(
        "/api/v1/auth/logout",
        headers=headers,
    )

    assert response.status_code == 204
    assert client.cookies.get(REFRESH_COOKIE_NAME) is None

    if with_access_token:
        logout.assert_awaited_once_with("test-access-token")
    else:
        logout.assert_not_awaited()


# Exercise local cookie removal with both a successful and a failed revocation
# call. The next refresh fails before reaching the service.
@pytest.mark.parametrize("revocation_fails", [False, True])
def test_refresh_after_logout_fails(
    client,
    monkeypatch,
    revocation_fails,
):
    monkeypatch.setattr(
        settings,
        "refresh_cookie_secure",
        False,
    )

    logout = AsyncMock(return_value=None)

    if revocation_fails:
        logout.side_effect = APIError(ErrorCode.AUTH_SERVICE_UNAVAILABLE)

    refresh = AsyncMock()

    monkeypatch.setattr(auth, "logout", logout)
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(
        REFRESH_COOKIE_NAME,
        "test-refresh-token",
        domain="testserver.local",
        path="/api/v1/auth",
    )

    logout_response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": "Bearer test-access-token"},
    )

    assert logout_response.status_code == (503 if revocation_fails else 204)

    if revocation_fails:
        assert logout_response.json() == {
            "code": "AUTH_SERVICE_UNAVAILABLE",
            "detail": "Authentication service unavailable",
        }
    else:
        assert logout_response.content == b""

    assert client.cookies.get(REFRESH_COOKIE_NAME) is None

    refresh_response = client.post("/api/v1/auth/refresh")

    assert refresh_response.status_code == 401
    assert refresh_response.json() == {
        "code": "MISSING_REFRESH_TOKEN",
        "detail": "Missing refresh token",
    }

    logout.assert_awaited_once_with("test-access-token")
    refresh.assert_not_awaited()


def test_logout_openapi_contract_has_no_request_body(client):
    response = client.get("/openapi.json")

    assert response.status_code == 200

    operation = response.json()["paths"]["/api/v1/auth/logout"]["post"]

    assert "requestBody" not in operation
    assert "204" in operation["responses"]
    assert "content" not in operation["responses"]["204"]


@pytest.mark.parametrize(
    ("headers", "code", "detail"),
    [
        ({}, "MISSING_ACCESS_TOKEN", "Missing access token"),
        (
            {"Authorization": "Basic test-token"},
            "INVALID_ACCESS_TOKEN",
            "Invalid or expired access token",
        ),
        ({"Authorization": "Bearer"}, "MISSING_ACCESS_TOKEN", "Missing access token"),
    ],
)
def test_protected_endpoint_still_requires_bearer(client, headers, code, detail):
    response = client.get("/api/v1/profiles/me", headers=headers)

    assert response.status_code == 401
    assert response.json() == {"code": code, "detail": detail}
    assert response.headers["www-authenticate"] == "Bearer"


def test_logout_openapi_declares_optional_bearer(client):
    response = client.get("/openapi.json")

    assert response.status_code == 200

    operation = response.json()["paths"]["/api/v1/auth/logout"]["post"]

    security = operation["security"]

    assert len(security) == 2
    assert {"HTTPBearer": []} in security
    assert {} in security


def test_protected_endpoint_openapi_declares_required_bearer(client):
    response = client.get("/openapi.json")

    assert response.status_code == 200

    schema = response.json()
    assert schema["components"]["securitySchemes"] == {
        "HTTPBearer": {"type": "http", "scheme": "bearer"},
    }
    for method in ("get", "patch"):
        operation = schema["paths"]["/api/v1/profiles/me"][method]
        assert operation["security"] == [{"HTTPBearer": []}]


@pytest.mark.parametrize(
    ("error", "status_code", "body"),
    [
        (
            APIError(ErrorCode.INVALID_CREDENTIALS),
            401,
            {"code": "INVALID_CREDENTIALS", "detail": "Invalid email or password"},
        ),
        (
            APIError(ErrorCode.MISSING_ACCESS_TOKEN),
            401,
            {"code": "MISSING_ACCESS_TOKEN", "detail": "Missing access token"},
        ),
        (
            APIError(ErrorCode.INVALID_ACCESS_TOKEN),
            401,
            {
                "code": "INVALID_ACCESS_TOKEN",
                "detail": "Invalid or expired access token",
            },
        ),
        (
            APIError(ErrorCode.MISSING_REFRESH_TOKEN),
            401,
            {"code": "MISSING_REFRESH_TOKEN", "detail": "Missing refresh token"},
        ),
        (
            APIError(ErrorCode.UNTRUSTED_ORIGIN),
            403,
            {"code": "UNTRUSTED_ORIGIN", "detail": "Untrusted request origin"},
        ),
        (
            HTTPException(401, "Legacy unauthorized"),
            401,
            {"detail": "Legacy unauthorized"},
        ),
        (HTTPException(403, "Legacy forbidden"), 403, {"detail": "Legacy forbidden"}),
    ],
)
def test_refresh_preserves_cookie_on_unrelated_auth_error(
    client, session, monkeypatch, error, status_code, body
):
    refresh = AsyncMock(side_effect=error)
    monkeypatch.setattr(auth, "refresh", refresh)
    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == status_code
    assert response.json() == body
    assert response.headers["cache-control"] == "no-store"
    assert "set-cookie" not in response.headers
    assert client.cookies.get(REFRESH_COOKIE_NAME) == "test-refresh-token"
    refresh.assert_awaited_once_with(session, "test-refresh-token")


@pytest.mark.parametrize(
    ("error", "status_code", "body"),
    [
        (
            APIError(ErrorCode.INVALID_CREDENTIALS),
            401,
            {"code": "INVALID_CREDENTIALS", "detail": "Invalid email or password"},
        ),
        (
            APIError(ErrorCode.MISSING_ACCESS_TOKEN),
            401,
            {"code": "MISSING_ACCESS_TOKEN", "detail": "Missing access token"},
        ),
        (
            APIError(ErrorCode.INVALID_REFRESH_TOKEN),
            401,
            {
                "code": "INVALID_REFRESH_TOKEN",
                "detail": "Invalid or expired refresh token",
            },
        ),
        (
            HTTPException(
                401, "Legacy unauthorized", headers={"WWW-Authenticate": "Bearer"}
            ),
            401,
            {"detail": "Legacy unauthorized"},
        ),
        (HTTPException(403, "Legacy forbidden"), 403, {"detail": "Legacy forbidden"}),
    ],
)
def test_logout_returns_unrelated_auth_error_and_clears_cookie(
    client, monkeypatch, error, status_code, body
):
    logout = AsyncMock(side_effect=error)
    monkeypatch.setattr(auth, "logout", logout)
    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")

    response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": "Bearer test-access-token"},
    )

    assert response.status_code == status_code
    assert response.json() == body
    assert response.headers["cache-control"] == "no-store"
    for name, value in (error.headers or {}).items():
        assert response.headers[name] == value
    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])
    cookie = cookies[REFRESH_COOKIE_NAME]
    assert cookie.value == ""
    assert cookie["max-age"] == "0"
    assert cookie["path"] == "/api/v1/auth"
    assert cookie["httponly"] is True
    assert cookie["secure"] is True
    assert cookie["samesite"] == "strict"
    assert not cookie["domain"]
    logout.assert_awaited_once_with("test-access-token")


def test_refresh_preserves_retry_after_and_cookie(client, session, monkeypatch):
    refresh = AsyncMock(
        side_effect=APIError(ErrorCode.AUTH_RATE_LIMITED, headers={"Retry-After": "60"})
    )
    monkeypatch.setattr(auth, "refresh", refresh)
    client.cookies.set(REFRESH_COOKIE_NAME, "test-refresh-token")

    response = client.post("/api/v1/auth/refresh")

    assert response.status_code == 429
    assert response.json() == {
        "code": "AUTH_RATE_LIMITED",
        "detail": "Too many authentication requests",
    }
    assert response.headers["retry-after"] == "60"
    assert response.headers["cache-control"] == "no-store"
    assert "set-cookie" not in response.headers
    assert client.cookies.get(REFRESH_COOKIE_NAME) == "test-refresh-token"
    refresh.assert_awaited_once_with(session, "test-refresh-token")


# Use endpoint-specific invalid fields and synthetic sensitive values to check
# both the stable diagnostics and omission of raw input.
@pytest.mark.parametrize(
    ("path", "payload", "expected_errors", "sensitive_values"),
    [
        pytest.param(
            "/api/v1/auth/register",
            {
                "email": "student@tum.de",
                "first_name": "Test",
                "last_name": "Student",
                "password": "abc123",
            },
            [
                {
                    "type": "string_too_short",
                    "loc": ["body", "password"],
                    "msg": "Value is too short",
                }
            ],
            ["abc123", "student@tum.de"],
            id="registration-short-password",
        ),
        pytest.param(
            "/api/v1/auth/register",
            {
                "email": "student@tum.de",
                "first_name": "Test",
                "last_name": "Student",
                "password": "SecretPassword",
            },
            [
                {
                    "type": "value_error",
                    "loc": ["body", "password"],
                    "msg": "Invalid field value",
                }
            ],
            ["SecretPassword", "student@tum.de"],
            id="registration-password-without-digits",
        ),
        pytest.param(
            "/api/v1/auth/register",
            {
                "email": "student@tum.de",
                "first_name": "Test",
                "last_name": "Student",
                "password": "987654321",
            },
            [
                {
                    "type": "value_error",
                    "loc": ["body", "password"],
                    "msg": "Invalid field value",
                }
            ],
            ["987654321", "student@tum.de"],
            id="registration-password-without-letters",
        ),
        pytest.param(
            "/api/v1/auth/register",
            {
                "email": "student@tum.de",
                "password": "SecretPassword123",
            },
            [
                {
                    "type": "missing",
                    "loc": ["body", "first_name"],
                    "msg": "Field required",
                },
                {
                    "type": "missing",
                    "loc": ["body", "last_name"],
                    "msg": "Field required",
                },
            ],
            ["SecretPassword123", "student@tum.de"],
            id="registration-missing-names",
        ),
        pytest.param(
            "/api/v1/auth/register",
            {},
            [
                {
                    "type": "missing",
                    "loc": ["body", "email"],
                    "msg": "Field required",
                },
                {
                    "type": "missing",
                    "loc": ["body", "first_name"],
                    "msg": "Field required",
                },
                {
                    "type": "missing",
                    "loc": ["body", "last_name"],
                    "msg": "Field required",
                },
                {
                    "type": "missing",
                    "loc": ["body", "password"],
                    "msg": "Field required",
                },
            ],
            [],
            id="registration-empty-body",
        ),
        pytest.param(
            "/api/v1/auth/login",
            {
                "email": "student@example.com",
                "password": "SecretPassword123",
            },
            [
                {
                    "type": "value_error",
                    "loc": ["body", "email"],
                    "msg": "Invalid field value",
                }
            ],
            ["student@example.com", "SecretPassword123"],
            id="login-non-tum-email",
        ),
        pytest.param(
            "/api/v1/auth/login",
            {
                "email": "invalid-email",
                "password": "SecretPassword123",
            },
            [
                {
                    "type": "value_error",
                    "loc": ["body", "email"],
                    "msg": "Invalid field value",
                }
            ],
            ["invalid-email", "SecretPassword123"],
            id="login-invalid-email-format",
        ),
        pytest.param(
            "/api/v1/auth/login",
            {
                "password": "SecretPassword123",
            },
            [
                {
                    "type": "missing",
                    "loc": ["body", "email"],
                    "msg": "Field required",
                }
            ],
            ["SecretPassword123"],
            id="login-missing-email",
        ),
        pytest.param(
            "/api/v1/auth/login",
            {
                "email": "student@tum.de",
            },
            [
                {
                    "type": "missing",
                    "loc": ["body", "password"],
                    "msg": "Field required",
                }
            ],
            ["student@tum.de"],
            id="login-missing-password",
        ),
        pytest.param(
            "/api/v1/auth/login",
            {
                "email": "student@tum.de",
                "password": 987654321,
            },
            [
                {
                    "type": "string_type",
                    "loc": ["body", "password"],
                    "msg": "Value must be a string",
                }
            ],
            ["987654321", "student@tum.de"],
            id="login-invalid-password-type",
        ),
        pytest.param(
            "/api/v1/auth/login",
            "SecretPassword123",
            [
                {
                    "type": "model_attributes_type",
                    "loc": ["body"],
                    "msg": "Invalid request body",
                }
            ],
            ["SecretPassword123"],
            id="login-invalid-body-type",
        ),
        pytest.param(
            "/api/v1/auth/verify-email",
            {
                "email": "student@tum.de",
                "code": "12345",
            },
            [
                {
                    "type": "string_too_short",
                    "loc": ["body", "code"],
                    "msg": "Value is too short",
                }
            ],
            ["12345", "student@tum.de"],
            id="verification-short-code",
        ),
        pytest.param(
            "/api/v1/auth/verify-email",
            {
                "email": "student@tum.de",
                "code": "1234567",
            },
            [
                {
                    "type": "string_too_long",
                    "loc": ["body", "code"],
                    "msg": "Value is too long",
                }
            ],
            ["1234567", "student@tum.de"],
            id="verification-long-code",
        ),
        pytest.param(
            "/api/v1/auth/verify-email",
            {
                "code": "987654",
            },
            [
                {
                    "type": "missing",
                    "loc": ["body", "email"],
                    "msg": "Field required",
                }
            ],
            ["987654"],
            id="verification-missing-email",
        ),
        pytest.param(
            "/api/v1/auth/verify-email",
            {
                "email": "student@tum.de",
                "code": 987654,
            },
            [
                {
                    "type": "string_type",
                    "loc": ["body", "code"],
                    "msg": "Value must be a string",
                }
            ],
            ["987654", "student@tum.de"],
            id="verification-invalid-code-type",
        ),
        pytest.param(
            "/api/v1/auth/resend-code",
            {
                "email": "student@example.com",
            },
            [
                {
                    "type": "value_error",
                    "loc": ["body", "email"],
                    "msg": "Invalid field value",
                }
            ],
            ["student@example.com"],
            id="resend-non-tum-email",
        ),
        pytest.param(
            "/api/v1/auth/resend-code",
            {},
            [
                {
                    "type": "missing",
                    "loc": ["body", "email"],
                    "msg": "Field required",
                }
            ],
            [],
            id="resend-missing-email",
        ),
    ],
)
def test_auth_validation_responses_are_sanitized(
    client,
    path,
    payload,
    expected_errors,
    sensitive_values,
):
    response = client.post(path, json=payload)

    assert response.status_code == 422
    assert response.headers.get_list("cache-control") == ["no-store"]
    assert response.json() == {"detail": expected_errors}
    assert "set-cookie" not in response.headers

    for sensitive_value in sensitive_values:
        assert sensitive_value not in response.text


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/auth/register",
        "/api/v1/auth/login",
        "/api/v1/auth/verify-email",
        "/api/v1/auth/resend-code",
    ],
)
def test_auth_malformed_json_responses_are_sanitized(client, path):
    response = client.post(
        path,
        content='{"password": "SecretPassword123", "code": "987654",',
        headers={"Content-Type": "application/json"},
    )

    assert response.status_code == 422
    assert response.headers.get_list("cache-control") == ["no-store"]
    assert response.json() == {
        "detail": [
            {
                "type": "json_invalid",
                "loc": ["body"],
                "msg": "Invalid JSON",
            }
        ]
    }
    assert "set-cookie" not in response.headers
    assert "SecretPassword123" not in response.text
    assert "987654" not in response.text


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/auth/register",
        "/api/v1/auth/login",
        "/api/v1/auth/verify-email",
        "/api/v1/auth/resend-code",
    ],
)
def test_auth_missing_request_body_responses_are_sanitized(
    client,
    path,
):
    response = client.post(path)

    assert response.status_code == 422
    assert response.headers.get_list("cache-control") == ["no-store"]
    assert response.json() == {
        "detail": [
            {
                "type": "missing",
                "loc": ["body"],
                "msg": "Field required",
            }
        ]
    }
    assert "set-cookie" not in response.headers


@pytest.fixture
def current_user():
    now = datetime.now(timezone.utc)

    return User(
        id=uuid4(),
        email="student@tum.de",
        role=UserRole.STUDENT,
        status=UserStatus.ACTIVE,
        suspended_until=None,
        created_at=now,
        updated_at=now,
    )


@pytest.fixture
def mock_current_user_auth(current_user, session, monkeypatch):
    """Patch upstream lookup while retaining local authorization."""
    authentication = AsyncMock(
        return_value=SupabaseUser(
            id=current_user.id,
            email=current_user.email,
            email_confirmed_at=datetime.now(timezone.utc),
        )
    )

    monkeypatch.setattr(
        core_auth,
        "get_current_auth_user",
        authentication,
    )

    session.get.return_value = current_user

    return authentication


@pytest.fixture
def current_user_headers():
    return {"Authorization": "Bearer test-access-token"}


def assert_current_user_response_headers(response):
    """Check response metadata shared across current-user outcomes."""
    assert response.headers.get_list("cache-control") == ["no-store"]
    assert "set-cookie" not in response.headers

    if response.status_code == 401:
        assert response.headers["www-authenticate"] == "Bearer"
    else:
        assert "www-authenticate" not in response.headers


@pytest.mark.parametrize(
    "role",
    [UserRole.STUDENT, UserRole.ADMIN],
)
def test_current_user_success(
    client,
    session,
    current_user,
    mock_current_user_auth,
    current_user_headers,
    role,
):
    current_user.role = role

    response = client.get(
        "/api/v1/auth/me",
        headers=current_user_headers,
    )

    assert response.status_code == 200
    assert response.json() == {
        "id": str(current_user.id),
        "email": current_user.email,
        "role": role.value,
        "status": "active",
        "suspended_until": None,
    }

    assert_current_user_response_headers(response)

    assert "cookie" not in response.request.headers

    mock_current_user_auth.assert_awaited_once_with("test-access-token")
    session.get.assert_awaited_once_with(
        User,
        current_user.id,
    )
    assert session.mock_calls == [
        call.get(User, current_user.id),
    ]


def test_current_user_normalizes_expired_suspension(
    client,
    session,
    current_user,
    mock_current_user_auth,
    current_user_headers,
):
    expired_at = datetime.now(timezone.utc) - timedelta(hours=1)

    current_user.status = UserStatus.SUSPENDED
    current_user.suspended_until = expired_at

    original_updated_at = current_user.updated_at

    response = client.get(
        "/api/v1/auth/me",
        headers=current_user_headers,
    )

    assert response.status_code == 200
    assert response.json() == {
        "id": str(current_user.id),
        "email": current_user.email,
        "role": "student",
        "status": "active",
        "suspended_until": None,
    }

    assert_current_user_response_headers(response)

    assert current_user.status is UserStatus.SUSPENDED
    assert current_user.suspended_until == expired_at
    assert current_user.updated_at == original_updated_at

    mock_current_user_auth.assert_awaited_once_with("test-access-token")
    session.get.assert_awaited_once_with(
        User,
        current_user.id,
    )
    assert session.mock_calls == [
        call.get(User, current_user.id),
    ]


# Remove the fixture's default Origin to check the bearer-only read with
# missing and untrusted origins.
@pytest.mark.parametrize(
    "origin",
    [
        None,
        "https://malicious.example.com",
        "null",
    ],
)
def test_current_user_does_not_require_trusted_origin(
    client,
    session,
    current_user,
    mock_current_user_auth,
    current_user_headers,
    origin,
):
    client.headers.pop("Origin", None)

    headers = current_user_headers.copy()

    if origin is not None:
        headers["Origin"] = origin

    response = client.get(
        "/api/v1/auth/me",
        headers=headers,
    )

    assert response.status_code == 200
    assert response.json() == {
        "id": str(current_user.id),
        "email": current_user.email,
        "role": "student",
        "status": "active",
        "suspended_until": None,
    }

    assert response.request.headers.get("origin") == origin

    assert_current_user_response_headers(response)

    mock_current_user_auth.assert_awaited_once_with("test-access-token")
    session.get.assert_awaited_once_with(
        User,
        current_user.id,
    )
    assert session.mock_calls == [
        call.get(User, current_user.id),
    ]


def test_current_user_ignores_refresh_cookie(
    client,
    session,
    current_user,
    mock_current_user_auth,
    current_user_headers,
    monkeypatch,
):
    refresh = AsyncMock()
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(
        REFRESH_COOKIE_NAME,
        "test-refresh-token",
        domain="testserver.local",
        path="/api/v1/auth",
    )

    response = client.get(
        "/api/v1/auth/me",
        headers=current_user_headers,
    )

    assert response.status_code == 200
    assert response.json() == {
        "id": str(current_user.id),
        "email": current_user.email,
        "role": "student",
        "status": "active",
        "suspended_until": None,
    }

    assert_current_user_response_headers(response)

    assert (
        f"{REFRESH_COOKIE_NAME}=test-refresh-token"
        in response.request.headers["cookie"]
    )
    assert client.cookies.get(REFRESH_COOKIE_NAME) == ("test-refresh-token")

    mock_current_user_auth.assert_awaited_once_with("test-access-token")
    refresh.assert_not_awaited()

    session.get.assert_awaited_once_with(
        User,
        current_user.id,
    )
    assert session.mock_calls == [
        call.get(User, current_user.id),
    ]


@pytest.mark.parametrize(
    ("headers", "code", "detail"),
    [
        (
            {},
            "MISSING_ACCESS_TOKEN",
            "Missing access token",
        ),
        (
            {"Authorization": "Bearer"},
            "MISSING_ACCESS_TOKEN",
            "Missing access token",
        ),
        (
            {"Authorization": "Basic test-token"},
            "INVALID_ACCESS_TOKEN",
            "Invalid or expired access token",
        ),
    ],
)
def test_current_user_requires_valid_bearer_header(
    client,
    session,
    mock_current_user_auth,
    headers,
    code,
    detail,
):
    response = client.get(
        "/api/v1/auth/me",
        headers=headers,
    )

    assert response.status_code == 401
    assert response.json() == {
        "code": code,
        "detail": detail,
    }

    assert_current_user_response_headers(response)

    mock_current_user_auth.assert_not_awaited()
    assert session.mock_calls == []


def test_current_user_rejects_invalid_access_token(
    client,
    session,
    mock_current_user_auth,
):
    mock_current_user_auth.side_effect = APIError(ErrorCode.INVALID_ACCESS_TOKEN)

    response = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": "Bearer invalid-token"},
    )

    assert response.status_code == 401
    assert response.json() == {
        "code": "INVALID_ACCESS_TOKEN",
        "detail": "Invalid or expired access token",
    }

    assert_current_user_response_headers(response)

    mock_current_user_auth.assert_awaited_once_with("invalid-token")
    assert session.mock_calls == []


def test_current_user_rejects_refresh_cookie_without_access_token(
    client,
    session,
    mock_current_user_auth,
    monkeypatch,
):
    refresh = AsyncMock()
    monkeypatch.setattr(auth, "refresh", refresh)

    client.cookies.set(
        REFRESH_COOKIE_NAME,
        "test-refresh-token",
        domain="testserver.local",
        path="/api/v1/auth",
    )

    response = client.get("/api/v1/auth/me")

    assert response.status_code == 401
    assert response.json() == {
        "code": "MISSING_ACCESS_TOKEN",
        "detail": "Missing access token",
    }

    assert_current_user_response_headers(response)

    assert (
        f"{REFRESH_COOKIE_NAME}=test-refresh-token"
        in response.request.headers["cookie"]
    )
    assert client.cookies.get(REFRESH_COOKIE_NAME) == ("test-refresh-token")

    mock_current_user_auth.assert_not_awaited()
    refresh.assert_not_awaited()
    assert session.mock_calls == []


def test_current_user_requires_registered_application_user(
    client,
    session,
    current_user,
    mock_current_user_auth,
    current_user_headers,
):
    session.get.return_value = None

    response = client.get(
        "/api/v1/auth/me",
        headers=current_user_headers,
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "ACCOUNT_VERIFICATION_REQUIRED",
        "detail": "Complete account verification before continuing",
    }

    assert_current_user_response_headers(response)

    mock_current_user_auth.assert_awaited_once_with("test-access-token")
    session.get.assert_awaited_once_with(
        User,
        current_user.id,
    )
    assert session.mock_calls == [
        call.get(User, current_user.id),
    ]


@pytest.mark.parametrize(
    ("status", "suspension_duration", "code", "detail"),
    [
        pytest.param(
            UserStatus.BANNED,
            None,
            "ACCOUNT_BANNED",
            "Account is banned",
            id="banned",
        ),
        pytest.param(
            UserStatus.SUSPENDED,
            timedelta(hours=1),
            "ACCOUNT_SUSPENDED",
            "Account is suspended",
            id="temporarily-suspended",
        ),
        pytest.param(
            UserStatus.SUSPENDED,
            None,
            "ACCOUNT_SUSPENDED",
            "Account is suspended",
            id="indefinitely-suspended",
        ),
    ],
)
def test_current_user_rejects_restricted_accounts(
    client,
    session,
    current_user,
    mock_current_user_auth,
    current_user_headers,
    status,
    suspension_duration,
    code,
    detail,
):
    current_user.status = status
    current_user.suspended_until = (
        datetime.now(timezone.utc) + suspension_duration
        if suspension_duration is not None
        else None
    )

    original_suspended_until = current_user.suspended_until

    response = client.get(
        "/api/v1/auth/me",
        headers=current_user_headers,
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": code,
        "detail": detail,
    }

    assert_current_user_response_headers(response)

    assert current_user.status is status
    assert current_user.suspended_until == original_suspended_until

    mock_current_user_auth.assert_awaited_once_with("test-access-token")
    session.get.assert_awaited_once_with(
        User,
        current_user.id,
    )
    assert session.mock_calls == [
        call.get(User, current_user.id),
    ]


@pytest.mark.parametrize(
    ("status_code", "code", "detail"),
    [
        (
            429,
            ErrorCode.AUTH_RATE_LIMITED,
            "Too many authentication requests",
        ),
        (
            502,
            ErrorCode.INVALID_AUTH_SERVICE_RESPONSE,
            "Invalid authentication service response",
        ),
        (
            503,
            ErrorCode.AUTH_SERVICE_UNAVAILABLE,
            "Authentication service unavailable",
        ),
    ],
)
def test_current_user_authentication_service_failure(
    client,
    session,
    mock_current_user_auth,
    current_user_headers,
    status_code,
    code,
    detail,
):
    mock_current_user_auth.side_effect = APIError(code)

    response = client.get(
        "/api/v1/auth/me",
        headers=current_user_headers,
    )

    assert response.status_code == status_code
    assert response.json() == {
        "code": code.value,
        "detail": detail,
    }

    assert_current_user_response_headers(response)

    mock_current_user_auth.assert_awaited_once_with("test-access-token")
    assert session.mock_calls == []


def test_current_user_preserves_retry_after(
    client,
    session,
    mock_current_user_auth,
    current_user_headers,
):
    mock_current_user_auth.side_effect = APIError(
        ErrorCode.AUTH_RATE_LIMITED,
        headers={"Retry-After": "60"},
    )

    response = client.get(
        "/api/v1/auth/me",
        headers=current_user_headers,
    )

    assert response.status_code == 429
    assert response.json() == {
        "code": "AUTH_RATE_LIMITED",
        "detail": "Too many authentication requests",
    }
    assert response.headers["retry-after"] == "60"

    assert_current_user_response_headers(response)

    mock_current_user_auth.assert_awaited_once_with("test-access-token")
    assert session.mock_calls == []


@pytest.mark.parametrize(
    ("error", "status_code", "code", "detail"),
    [
        pytest.param(
            OperationalError(
                None,
                None,
                Exception("Database unavailable"),
            ),
            503,
            "DATABASE_UNAVAILABLE",
            "Database temporarily unavailable",
            id="database-unavailable",
        ),
        pytest.param(
            SQLAlchemyError("Database error"),
            500,
            "DATABASE_ERROR",
            "An internal database error occurred",
            id="database-error",
        ),
    ],
)
def test_current_user_database_failure(
    client,
    session,
    current_user,
    mock_current_user_auth,
    current_user_headers,
    error,
    status_code,
    code,
    detail,
):
    session.get.side_effect = error

    response = client.get(
        "/api/v1/auth/me",
        headers=current_user_headers,
    )

    assert response.status_code == status_code
    assert response.json() == {
        "code": code,
        "detail": detail,
    }

    assert_current_user_response_headers(response)

    mock_current_user_auth.assert_awaited_once_with("test-access-token")
    session.get.assert_awaited_once_with(
        User,
        current_user.id,
    )
    assert session.mock_calls == [
        call.get(User, current_user.id),
    ]


def test_current_user_openapi_contract(client):
    response = client.get("/openapi.json")

    assert response.status_code == 200

    schema = response.json()
    path = schema["paths"]["/api/v1/auth/me"]
    operation = path["get"]

    assert set(path) == {"get"}

    assert operation["security"] == [{"HTTPBearer": []}]

    assert schema["components"]["securitySchemes"]["HTTPBearer"] == {
        "type": "http",
        "scheme": "bearer",
    }

    assert "requestBody" not in operation
    assert "parameters" not in operation

    assert operation["responses"]["200"]["content"]["application/json"]["schema"] == {
        "$ref": "#/components/schemas/CurrentUserResponse",
    }

    schemas = schema["components"]["schemas"]
    current_user_schema = schemas["CurrentUserResponse"]
    properties = current_user_schema["properties"]

    expected_fields = {
        "id",
        "email",
        "role",
        "status",
        "suspended_until",
    }

    assert set(properties) == expected_fields
    assert set(current_user_schema["required"]) == expected_fields

    assert properties["id"]["type"] == "string"
    assert properties["id"]["format"] == "uuid"

    assert properties["email"]["type"] == "string"

    assert properties["role"]["$ref"] == ("#/components/schemas/UserRole")
    assert properties["status"]["$ref"] == ("#/components/schemas/UserStatus")

    assert set(schemas["UserRole"]["enum"]) == {
        "student",
        "admin",
    }
    assert set(schemas["UserStatus"]["enum"]) == {
        "active",
        "suspended",
        "banned",
    }

    assert {
        "type": "string",
        "format": "date-time",
    } in properties["suspended_until"]["anyOf"]

    assert {
        "type": "null",
    } in properties["suspended_until"]["anyOf"]


# A stored active account may still carry suspension metadata. Verify response
# normalization without altering the ORM object or issuing writes.
def test_current_user_normalizes_stale_suspension_metadata(
    client,
    session,
    current_user,
    mock_current_user_auth,
    current_user_headers,
):
    stale_suspended_until = datetime.now(timezone.utc) + timedelta(hours=1)

    current_user.status = UserStatus.ACTIVE
    current_user.suspended_until = stale_suspended_until

    original_updated_at = current_user.updated_at

    response = client.get(
        "/api/v1/auth/me",
        headers=current_user_headers,
    )

    assert response.status_code == 200
    assert response.json() == {
        "id": str(current_user.id),
        "email": current_user.email,
        "role": "student",
        "status": "active",
        "suspended_until": None,
    }

    assert_current_user_response_headers(response)

    assert current_user.status is UserStatus.ACTIVE
    assert current_user.suspended_until == stale_suspended_until
    assert current_user.updated_at == original_updated_at

    mock_current_user_auth.assert_awaited_once_with("test-access-token")
    session.get.assert_awaited_once_with(
        User,
        current_user.id,
    )
    assert session.mock_calls == [
        call.get(User, current_user.id),
    ]
