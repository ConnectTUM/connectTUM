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
    mock_supabase(lambda request: httpx.Response(400))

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
    mock_supabase(lambda request: httpx.Response(upstream_status))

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
    mock_supabase(lambda request: httpx.Response(400))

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
    mock_supabase(lambda request: httpx.Response(400))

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
    mock_supabase(lambda request: httpx.Response(401))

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
        return httpx.Response(status_code)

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
        return httpx.Response(status_code)

    monkeypatch.setattr(supabase_auth, "auth_request", mock_auth_request)

    with pytest.raises(APIError) as exc:
        asyncio.run(supabase_auth.sign_out("invalid-token"))

    assert exc.value.status_code == 401
    assert exc.value.code == ErrorCode.INVALID_ACCESS_TOKEN
    assert exc.value.detail == "Invalid or expired access token"
