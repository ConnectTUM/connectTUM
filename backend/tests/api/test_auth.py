from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.db.session import get_db
from app.main import app
from app.schemas.auth import AuthResponse
from app.services import auth


@pytest.fixture
def session():
    return MagicMock(spec=AsyncSession)


@pytest.fixture
def client(session):
    async def override_get_db():
        yield session

    app.dependency_overrides[get_db] = override_get_db

    try:
        with TestClient(app) as test_client:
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
def auth_response():
    return AuthResponse(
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
        AsyncMock(
            side_effect=HTTPException(
                status_code=400,
                detail="Unable to create account",
            )
        ),
    )

    response = client.post(
        "/api/v1/auth/register",
        json=registration_data,
    )

    assert response.status_code == 400
    assert response.json() == {"detail": "Unable to create account"}


def test_verify_email(client, verification_data, auth_response, monkeypatch):
    verify = AsyncMock(return_value=auth_response)
    monkeypatch.setattr(auth, "verify_email", verify)

    response = client.post(
        "/api/v1/auth/verify-email",
        json=verification_data,
    )

    assert response.status_code == 200
    assert response.json() == auth_response.model_dump()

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
        AsyncMock(
            side_effect=HTTPException(
                status_code=400,
                detail="Invalid or expired verification code",
            )
        ),
    )

    response = client.post(
        "/api/v1/auth/verify-email",
        json=verification_data,
    )

    assert response.status_code == 400
    assert response.json() == {"detail": "Invalid or expired verification code"}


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


def test_login(client, login_data, auth_response, monkeypatch):
    login = AsyncMock(return_value=auth_response)
    monkeypatch.setattr(auth, "login", login)

    response = client.post(
        "/api/v1/auth/login",
        json=login_data,
    )

    assert response.status_code == 200
    assert response.json() == auth_response.model_dump()

    login.assert_awaited_once()


def test_login_invalid_credentials(client, login_data, monkeypatch):
    monkeypatch.setattr(
        auth,
        "login",
        AsyncMock(
            side_effect=HTTPException(
                status_code=401,
                detail="Invalid email or password",
            )
        ),
    )

    response = client.post(
        "/api/v1/auth/login",
        json=login_data,
    )

    assert response.status_code == 401
    assert response.json() == {"detail": "Invalid email or password"}


@pytest.mark.parametrize(
    "detail",
    ["Account is banned", "Account is suspended"],
)
def test_login_restricted_account(client, login_data, monkeypatch, detail):
    monkeypatch.setattr(
        auth,
        "login",
        AsyncMock(
            side_effect=HTTPException(
                status_code=403,
                detail=detail,
            )
        ),
    )

    response = client.post(
        "/api/v1/auth/login",
        json=login_data,
    )

    assert response.status_code == 403
    assert response.json() == {"detail": detail}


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
    ("status_code", "detail"),
    [
        (429, "Too many authentication requests"),
        (502, "Invalid authentication service response"),
        (503, "Authentication service unavailable"),
    ],
)
def test_login_upstream_failure(client, login_data, monkeypatch, status_code, detail):
    monkeypatch.setattr(
        auth,
        "login",
        AsyncMock(
            side_effect=HTTPException(
                status_code=status_code,
                detail=detail,
            )
        ),
    )

    response = client.post(
        "/api/v1/auth/login",
        json=login_data,
    )

    assert response.status_code == status_code
    assert response.json() == {"detail": detail}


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


def test_refresh_success(client, monkeypatch):
    refresh = AsyncMock(
        return_value=AuthResponse(
            access_token="new-access-token",
            refresh_token="new-refresh-token",
            expires_in=3600,
        )
    )

    monkeypatch.setattr(auth, "refresh", refresh)

    response = client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": "old-refresh-token"},
    )

    assert response.status_code == 200
    assert response.json() == {
        "access_token": "new-access-token",
        "refresh_token": "new-refresh-token",
        "expires_in": 3600,
        "token_type": "bearer",
    }

    refresh.assert_awaited_once()
    assert refresh.call_args.args[1].refresh_token == "old-refresh-token"


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"refresh_token": ""},
        {"refresh_token": None},
        {"refresh_token": 123456},
    ],
)
def test_refresh_invalid_payload(client, monkeypatch, payload):
    refresh = AsyncMock()
    monkeypatch.setattr(auth, "refresh", refresh)

    response = client.post(
        "/api/v1/auth/refresh",
        json=payload,
    )

    assert response.status_code == 422
    refresh.assert_not_awaited()


def test_refresh_invalid_token(client, monkeypatch):
    monkeypatch.setattr(
        auth,
        "refresh",
        AsyncMock(
            side_effect=HTTPException(
                status_code=401,
                detail="Invalid or expired refresh token",
            )
        ),
    )

    response = client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": "invalid-token"},
    )

    assert response.status_code == 401
    assert response.json()["detail"] == "Invalid or expired refresh token"


@pytest.mark.parametrize(
    "detail",
    [
        "Account is banned",
        "Account is suspended",
        "Complete account verification before continuing",
    ],
)
def test_refresh_restricted_account(client, monkeypatch, detail):
    monkeypatch.setattr(
        auth,
        "refresh",
        AsyncMock(
            side_effect=HTTPException(
                status_code=403,
                detail=detail,
            )
        ),
    )

    response = client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": "test-token"},
    )

    assert response.status_code == 403
    assert response.json()["detail"] == detail


def test_logout_success(client, monkeypatch):
    logout = AsyncMock(return_value=None)
    monkeypatch.setattr(auth, "logout", logout)

    response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": "Bearer test-access-token"},
    )

    assert response.status_code == 204
    assert response.content == b""

    logout.assert_awaited_once_with("test-access-token")


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Authorization": "Basic test-token"},
        {"Authorization": "Bearer"},
    ],
)
def test_logout_missing_or_invalid_header(client, monkeypatch, headers):
    logout = AsyncMock()
    monkeypatch.setattr(auth, "logout", logout)

    response = client.post(
        "/api/v1/auth/logout",
        headers=headers,
    )

    assert response.status_code in (401, 403)
    logout.assert_not_awaited()


def test_logout_invalid_token(client, monkeypatch):
    monkeypatch.setattr(
        auth,
        "logout",
        AsyncMock(
            side_effect=HTTPException(
                status_code=401,
                detail="Invalid or expired access token",
            )
        ),
    )

    response = client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": "Bearer invalid-token"},
    )

    assert response.status_code == 401
    assert response.json()["detail"] == "Invalid or expired access token"
