"""Check the no-store policy at the ASGI response boundary.

A small app covers versioned path matching, error and preflight responses,
replacement of cache headers, retention of cookies and streaming content.
Mock ASGI calls check pass-through for non-HTTP scopes. Main-app requests
also check how the installed middleware and handlers compose.
"""

from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient
from pydantic import BaseModel

from app.core.errors import APIError, ErrorCode
from app.core.exceptions import register_exception_handlers
from app.core.middleware import APINoStoreMiddleware, is_versioned_api_path

TRUSTED_ORIGIN = "http://localhost:4200"


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1",
        "/api/v1/",
        "/api/v1/auth/login",
        "/api/v1/auth/refresh",
        "/api/v1/profiles/me",
        "/api/v1/groups",
        "/api/v1/nonexistent",
    ],
)
def test_is_versioned_api_path_accepts_api_paths(path):
    assert is_versioned_api_path(path) is True


@pytest.mark.parametrize(
    "path",
    [
        "",
        "/",
        "/api",
        "/api/",
        "/api/v10",
        "/api/v10/auth/login",
        "/api/v1-example",
        "/api/v1example",
        "/api/health",
        "/docs",
        "/redoc",
        "/openapi.json",
        "/index.html",
        "/assets/logo.svg",
        "/API/v1",
    ],
)
def test_is_versioned_api_path_rejects_non_api_paths(path):
    assert is_versioned_api_path(path) is False


class ExamplePayload(BaseModel):
    value: int


@pytest.fixture
def middleware_client():
    """Reproduce the production order of CORS and no-store middleware."""
    test_app = FastAPI()

    register_exception_handlers(test_app)

    test_app.add_middleware(
        CORSMiddleware,
        allow_origins=[TRUSTED_ORIGIN],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    test_app.add_middleware(APINoStoreMiddleware)

    @test_app.get("/api/v1/success")
    async def api_success():
        return {"status": "ok"}

    @test_app.get("/success")
    async def non_api_success():
        return {"status": "ok"}

    @test_app.get("/api/v1/cacheable")
    async def api_cacheable():
        return Response(
            content="API response",
            headers={"Cache-Control": "public, max-age=3600"},
        )

    @test_app.get("/cacheable")
    async def non_api_cacheable():
        return Response(
            content="Non-API response",
            headers={"Cache-Control": "public, max-age=3600"},
        )

    @test_app.get("/api/v1/duplicate-cache-headers")
    async def duplicate_cache_headers():
        response = Response(content="API response")
        response.headers.append("Cache-Control", "public")
        response.headers.append("Cache-Control", "max-age=3600")
        return response

    @test_app.get("/api/v1/cookies")
    async def api_cookies():
        response = Response(
            content="API response",
            media_type="text/plain",
            headers={"X-Test-Header": "preserved"},
        )
        response.set_cookie("first_cookie", "first_value")
        response.set_cookie("second_cookie", "second_value")
        return response

    @test_app.get("/api/v1/api-error")
    async def api_error():
        raise APIError(
            ErrorCode.AUTH_RATE_LIMITED,
            headers={"Retry-After": "60"},
        )

    @test_app.get("/api/v1/http-error")
    async def http_error():
        raise HTTPException(
            status_code=401,
            detail="Not authenticated",
            headers={"WWW-Authenticate": "Bearer"},
        )

    @test_app.post("/api/v1/validate")
    async def validate_payload(payload: ExamplePayload):
        return payload

    @test_app.get("/api/v1/no-content", status_code=204)
    async def no_content():
        return Response(status_code=204)

    @test_app.get("/api/v1/trailing-slash/")
    async def trailing_slash():
        return {"status": "ok"}

    @test_app.get("/api/v1/stream")
    async def stream():
        async def generate():
            yield b"first chunk"
            yield b"second chunk"

        return StreamingResponse(
            generate(),
            media_type="text/plain",
        )

    with TestClient(test_app) as client:
        yield client


def test_api_success_response_has_no_store(middleware_client):
    response = middleware_client.get("/api/v1/success")

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {"status": "ok"}


def test_non_api_success_response_is_unchanged(middleware_client):
    response = middleware_client.get("/success")

    assert response.status_code == 200
    assert "cache-control" not in response.headers
    assert response.json() == {"status": "ok"}


def test_api_cache_control_is_overwritten(middleware_client):
    response = middleware_client.get("/api/v1/cacheable")

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.text == "API response"


def test_non_api_cache_control_is_preserved(middleware_client):
    response = middleware_client.get("/cacheable")

    assert response.status_code == 200
    assert response.headers["cache-control"] == "public, max-age=3600"
    assert response.text == "Non-API response"


def test_duplicate_cache_control_headers_are_replaced(middleware_client):
    response = middleware_client.get("/api/v1/duplicate-cache-headers")

    assert response.status_code == 200
    assert response.headers.get_list("cache-control") == ["no-store"]


def test_middleware_preserves_cookies_and_other_headers(middleware_client):
    response = middleware_client.get("/api/v1/cookies")

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-test-header"] == "preserved"
    assert response.headers["content-type"] == "text/plain; charset=utf-8"
    assert response.text == "API response"

    cookies = response.headers.get_list("set-cookie")

    assert len(cookies) == 2
    assert any("first_cookie=first_value" in cookie for cookie in cookies)
    assert any("second_cookie=second_value" in cookie for cookie in cookies)


def test_structured_api_error_has_no_store(middleware_client):
    response = middleware_client.get("/api/v1/api-error")

    assert response.status_code == 429
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["retry-after"] == "60"
    assert response.json() == {
        "code": "AUTH_RATE_LIMITED",
        "detail": "Too many authentication requests",
    }


def test_http_exception_has_no_store(middleware_client):
    response = middleware_client.get("/api/v1/http-error")

    assert response.status_code == 401
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["www-authenticate"] == "Bearer"
    assert response.json() == {"detail": "Not authenticated"}


def test_validation_error_has_no_store(middleware_client):
    response = middleware_client.post(
        "/api/v1/validate",
        json={"value": "invalid"},
    )

    assert response.status_code == 422
    assert response.headers["cache-control"] == "no-store"
    assert isinstance(response.json()["detail"], list)


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1",
        "/api/v1/",
        "/api/v1/nonexistent",
    ],
)
def test_api_not_found_response_has_no_store(middleware_client, path):
    response = middleware_client.get(path)

    assert response.status_code == 404
    assert response.headers["cache-control"] == "no-store"


@pytest.mark.parametrize(
    "path",
    [
        "/nonexistent",
        "/api/v10",
        "/api/v1-example",
    ],
)
def test_non_api_not_found_response_is_unchanged(middleware_client, path):
    response = middleware_client.get(path)

    assert response.status_code == 404
    assert "cache-control" not in response.headers


def test_method_not_allowed_response_has_no_store(middleware_client):
    response = middleware_client.post("/api/v1/success")

    assert response.status_code == 405
    assert response.headers["cache-control"] == "no-store"
    assert "GET" in response.headers["allow"]


def test_no_content_response_has_no_store(middleware_client):
    response = middleware_client.get("/api/v1/no-content")

    assert response.status_code == 204
    assert response.headers["cache-control"] == "no-store"
    assert response.content == b""


def test_redirect_response_has_no_store(middleware_client):
    response = middleware_client.get(
        "/api/v1/trailing-slash",
        follow_redirects=False,
    )

    assert response.status_code == 307
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["location"].endswith("/api/v1/trailing-slash/")


def test_cors_preflight_response_has_no_store(middleware_client):
    response = middleware_client.options(
        "/api/v1/success",
        headers={
            "Origin": TRUSTED_ORIGIN,
            "Access-Control-Request-Method": "GET",
        },
    )

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["access-control-allow-origin"] == TRUSTED_ORIGIN
    assert response.headers["access-control-allow-credentials"] == "true"


def test_rejected_cors_preflight_response_has_no_store(middleware_client):
    response = middleware_client.options(
        "/api/v1/success",
        headers={
            "Origin": "https://untrusted.example",
            "Access-Control-Request-Method": "GET",
        },
    )

    assert response.status_code == 400
    assert response.headers["cache-control"] == "no-store"
    assert "access-control-allow-origin" not in response.headers


def test_cors_headers_are_preserved(middleware_client):
    response = middleware_client.get(
        "/api/v1/success",
        headers={"Origin": TRUSTED_ORIGIN},
    )

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["access-control-allow-origin"] == TRUSTED_ORIGIN
    assert response.headers["access-control-allow-credentials"] == "true"


def test_streaming_response_is_preserved(middleware_client):
    with middleware_client.stream("GET", "/api/v1/stream") as response:
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert b"".join(response.iter_bytes()) == b"first chunksecond chunk"


# Call the middleware directly with mocked ASGI callables. Lifespan and
# WebSocket scope checks exercise forwarding without running either protocol.
@pytest.mark.anyio
@pytest.mark.parametrize(
    "scope",
    [
        {"type": "lifespan"},
        {"type": "websocket", "path": "/api/v1/socket"},
    ],
)
async def test_non_http_scopes_are_passed_through(scope):
    underlying_app = AsyncMock()
    receive = AsyncMock()
    send = AsyncMock()

    middleware = APINoStoreMiddleware(underlying_app)

    await middleware(scope, receive, send)

    underlying_app.assert_awaited_once_with(scope, receive, send)


@pytest.fixture
def application_client():
    """Enter the real app's lifespan for middleware and handler wiring checks."""
    from app.main import app

    with TestClient(app) as client:
        yield client


@pytest.mark.parametrize(
    ("path", "expected_status"),
    [
        ("/api/v1", 404),
        ("/api/v1/nonexistent", 404),
        ("/api/v1/profiles/me", 401),
    ],
)
def test_application_api_responses_have_no_store(
    application_client,
    path,
    expected_status,
):
    response = application_client.get(path)

    assert response.status_code == expected_status
    assert response.headers.get_list("cache-control") == ["no-store"]


@pytest.mark.parametrize(
    ("path", "expected_status"),
    [
        ("/api/health", 200),
        ("/docs", 200),
        ("/redoc", 200),
        ("/openapi.json", 200),
        ("/api/v10", 404),
        ("/api/v1-example", 404),
    ],
)
def test_application_non_api_responses_are_unaffected(
    application_client,
    path,
    expected_status,
):
    response = application_client.get(path)

    assert response.status_code == expected_status
    assert "cache-control" not in response.headers


def test_application_authentication_validation_error_has_no_store(
    application_client,
):
    response = application_client.post(
        "/api/v1/auth/register",
        json={},
    )

    assert response.status_code == 422
    assert response.headers.get_list("cache-control") == ["no-store"]


def test_application_untrusted_origin_error_has_no_store(
    application_client,
):
    response = application_client.post(
        "/api/v1/auth/login",
        headers={"Origin": "https://untrusted.invalid"},
        json={
            "email": "student@tum.de",
            "password": "TestPassword123",
        },
    )

    assert response.status_code == 403
    assert response.headers.get_list("cache-control") == ["no-store"]
    assert response.json() == {
        "code": "UNTRUSTED_ORIGIN",
        "detail": "Untrusted request origin",
    }


def test_application_missing_access_token_has_no_store(
    application_client,
):
    response = application_client.get("/api/v1/profiles/me")

    assert response.status_code == 401
    assert response.headers.get_list("cache-control") == ["no-store"]
    assert response.headers["www-authenticate"] == "Bearer"
    assert response.json() == {
        "code": "MISSING_ACCESS_TOKEN",
        "detail": "Missing access token",
    }


def test_application_cors_preflight_has_no_store(application_client):
    from app.core.config import settings

    response = application_client.options(
        "/api/v1/auth/login",
        headers={
            "Origin": settings.frontend_url,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )

    assert response.status_code == 200
    assert response.headers.get_list("cache-control") == ["no-store"]
    assert response.headers["access-control-allow-origin"] == settings.frontend_url
    assert response.headers["access-control-allow-credentials"] == "true"
