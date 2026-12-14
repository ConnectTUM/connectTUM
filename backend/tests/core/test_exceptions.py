"""Check error serialization and handler registration with synthetic failures.

Small FastAPI apps exercise structured details, header preservation and
auth request validation sanitization. Selected requests to the main app
check handler wiring and safe database and unexpected error responses.
Injected exceptions exercise response mapping without requiring a failed
database or upstream request.
"""

import json
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError, SQLAlchemyError

from app.core.config import settings
from app.core.errors import APIError, ErrorCode
from app.core.exceptions import (
    create_error_response,
    register_exception_handlers,
)
from app.main import app
from app.services import auth


# Inject errors through the login service so the main app distinguishes
# connection unavailability from other database failures without exposing the
# underlying SQL or exception messages.
@pytest.mark.parametrize(
    ("exception", "status_code", "code", "detail"),
    [
        (
            OperationalError(
                "SELECT * FROM users",
                {},
                Exception("Sensitive connection information"),
            ),
            503,
            "DATABASE_UNAVAILABLE",
            "Database temporarily unavailable",
        ),
        (
            SQLAlchemyError("Sensitive database information"),
            500,
            "DATABASE_ERROR",
            "An internal database error occurred",
        ),
    ],
)
def test_database_exception_handler(
    monkeypatch,
    exception,
    status_code,
    code,
    detail,
):
    monkeypatch.setattr(
        auth,
        "login",
        AsyncMock(side_effect=exception),
    )

    with TestClient(app) as client:
        response = client.post(
            "/api/v1/auth/login",
            headers={"Origin": settings.frontend_url},
            json={
                "email": "student@tum.de",
                "password": "TestPassword123",
            },
        )

    assert response.status_code == status_code
    assert response.headers["content-type"] == "application/json"
    assert response.headers.get_list("cache-control") == ["no-store"]

    assert response.json() == {
        "code": code,
        "detail": detail,
    }

    assert "Sensitive" not in response.text
    assert "SELECT" not in response.text


def test_create_error_response_from_api_error():
    response = create_error_response(APIError(ErrorCode.ACCOUNT_BANNED))

    assert response.status_code == 403
    assert response.headers["content-type"] == "application/json"

    assert json.loads(response.body) == {
        "code": "ACCOUNT_BANNED",
        "detail": "Account is banned",
    }


def test_create_error_response_from_http_exception():
    response = create_error_response(
        HTTPException(
            status_code=404,
            detail="Resource not found",
        )
    )

    assert response.status_code == 404

    assert json.loads(response.body) == {
        "detail": "Resource not found",
    }


def test_create_error_response_preserves_api_error_headers():
    response = create_error_response(
        APIError(
            ErrorCode.AUTH_RATE_LIMITED,
            headers={"Retry-After": "60"},
        )
    )

    assert response.status_code == 429
    assert response.headers["retry-after"] == "60"

    assert json.loads(response.body) == {
        "code": "AUTH_RATE_LIMITED",
        "detail": "Too many authentication requests",
    }


def test_create_error_response_preserves_http_exception_headers():
    response = create_error_response(
        HTTPException(
            status_code=401,
            detail="Not authenticated",
            headers={"WWW-Authenticate": "Bearer"},
        )
    )

    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"

    assert json.loads(response.body) == {
        "detail": "Not authenticated",
    }


def test_create_error_response_preserves_structured_detail():
    detail = {
        "field": "email",
        "message": "Invalid email",
    }

    response = create_error_response(
        HTTPException(
            status_code=400,
            detail=detail,
        )
    )

    assert response.status_code == 400
    assert json.loads(response.body) == {"detail": detail}


@pytest.fixture
def error_client():
    """Expose controlled HTTP errors on a fresh app with standard handlers."""
    test_app = FastAPI()

    register_exception_handlers(test_app)

    @test_app.get("/api-error/{code}")
    async def raise_api_error(code: ErrorCode):
        raise APIError(code)

    @test_app.get("/http-error")
    async def raise_http_error():
        raise HTTPException(
            status_code=404,
            detail="Resource not found",
        )

    @test_app.get("/rate-limited")
    async def raise_rate_limit_error():
        raise APIError(
            ErrorCode.AUTH_RATE_LIMITED,
            headers={"Retry-After": "60"},
        )

    @test_app.get("/invalid-access-token")
    async def raise_access_token_error():
        raise APIError(
            ErrorCode.INVALID_ACCESS_TOKEN,
            headers={"WWW-Authenticate": "Bearer"},
        )

    with TestClient(test_app) as client:
        yield client


@pytest.mark.parametrize("code", list(ErrorCode))
def test_api_error_handler_serializes_error(error_client, code):
    error = APIError(code)

    response = error_client.get(f"/api-error/{code.value}")

    assert response.status_code == error.status_code
    assert response.headers["content-type"] == "application/json"

    assert response.json() == {
        "code": code.value,
        "detail": error.detail,
    }


def test_standard_http_exception_remains_unchanged(error_client):
    response = error_client.get("/http-error")

    assert response.status_code == 404

    assert response.json() == {
        "detail": "Resource not found",
    }


def test_api_error_handler_preserves_retry_after(error_client):
    response = error_client.get("/rate-limited")

    assert response.status_code == 429
    assert response.headers["retry-after"] == "60"

    assert response.json() == {
        "code": "AUTH_RATE_LIMITED",
        "detail": "Too many authentication requests",
    }


def test_api_error_handler_preserves_authentication_header(error_client):
    response = error_client.get("/invalid-access-token")

    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"

    assert response.json() == {
        "code": "INVALID_ACCESS_TOKEN",
        "detail": "Invalid or expired access token",
    }


def test_api_error_handler_is_registered_on_main_app(monkeypatch):
    monkeypatch.setattr(
        auth,
        "login",
        AsyncMock(side_effect=APIError(ErrorCode.INVALID_CREDENTIALS)),
    )

    with TestClient(app) as client:
        response = client.post(
            "/api/v1/auth/login",
            headers={"Origin": settings.frontend_url},
            json={
                "email": "student@tum.de",
                "password": "WrongPassword123",
            },
        )

    assert response.status_code == 401

    assert response.json() == {
        "code": "INVALID_CREDENTIALS",
        "detail": "Invalid email or password",
    }


@pytest.fixture
def unexpected_error_app():
    """Raise the same exception on API and near-prefix paths."""
    test_app = FastAPI()

    register_exception_handlers(test_app)

    @test_app.get("/api/v1")
    @test_app.get("/api/v1/unexpected-error")
    @test_app.get("/unexpected-error")
    @test_app.get("/api/v10/unexpected-error")
    @test_app.get("/api/v1-example/unexpected-error")
    async def raise_unexpected_error():
        raise RuntimeError("Sensitive internal error information")

    return test_app


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1",
        "/api/v1/unexpected-error",
    ],
)
def test_unexpected_api_error_has_no_store(unexpected_error_app, path):
    with TestClient(
        unexpected_error_app,
        raise_server_exceptions=False,
    ) as client:
        response = client.get(path)

    assert response.status_code == 500
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["content-type"] == "text/plain; charset=utf-8"
    assert response.text == "Internal Server Error"


@pytest.mark.parametrize(
    "path",
    [
        "/unexpected-error",
        "/api/v10/unexpected-error",
        "/api/v1-example/unexpected-error",
    ],
)
def test_unexpected_non_api_error_is_unchanged(unexpected_error_app, path):
    with TestClient(
        unexpected_error_app,
        raise_server_exceptions=False,
    ) as client:
        response = client.get(path)

    assert response.status_code == 500
    assert "cache-control" not in response.headers
    assert response.headers["content-type"] == "text/plain; charset=utf-8"
    assert response.text == "Internal Server Error"


def test_unexpected_error_is_still_propagated(unexpected_error_app):
    with TestClient(unexpected_error_app) as client:
        with pytest.raises(
            RuntimeError,
            match="Sensitive internal error information",
        ):
            client.get("/api/v1/unexpected-error")


def test_unexpected_error_handler_is_registered_on_main_app(monkeypatch):
    mock_login = AsyncMock(
        side_effect=RuntimeError("Sensitive internal error information"),
    )

    monkeypatch.setattr(auth, "login", mock_login)

    with TestClient(app, raise_server_exceptions=False) as client:
        response = client.post(
            "/api/v1/auth/login",
            headers={"Origin": settings.frontend_url},
            json={
                "email": "student@tum.de",
                "password": "TestPassword123",
            },
        )

    assert response.status_code == 500
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["content-type"] == "text/plain; charset=utf-8"
    assert response.text == "Internal Server Error"
    assert "set-cookie" not in response.headers

    mock_login.assert_awaited_once()


@pytest.fixture
def validation_exception_app():
    """Exercise distinct validation failures through the same handlers.

    Routes expose ordinary binding errors, synthetic request errors and an
    internal Pydantic error.
    """
    from fastapi.exceptions import RequestValidationError
    from pydantic import BaseModel

    from app.core.middleware import APINoStoreMiddleware

    test_app = FastAPI()

    register_exception_handlers(test_app)
    test_app.add_middleware(APINoStoreMiddleware)

    class ValidationPayload(BaseModel):
        password: str

    @test_app.post("/api/v1/auth")
    @test_app.post("/api/v1/auth/example")
    @test_app.post("/api/v1/authentication/example")
    @test_app.post("/api/v1/auth-example/example")
    @test_app.post("/api/v1/profiles/example")
    @test_app.post("/api/v10/auth/example")
    @test_app.post("/example")
    async def validate_payload(payload: ValidationPayload):
        return payload

    @test_app.get("/api/v1/auth/synthetic-validation-error")
    async def synthetic_validation_error():
        raise RequestValidationError(
            [
                {
                    "type": "SecretErrorType",
                    "loc": ("body", "SecretFieldName"),
                    "msg": "SecretErrorMessage",
                    "input": "SecretInput",
                    "ctx": {
                        "reason": "SecretContext",
                    },
                    "unexpected_property": "SecretProperty",
                }
            ],
            body={"password": "SecretPassword123"},
        )

    @test_app.get("/api/v1/auth/non-request-validation-error")
    async def non_request_validation_error():
        ValidationPayload.model_validate(
            {"password": None},
        )

    return test_app


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/auth",
        "/api/v1/auth/example",
    ],
)
def test_auth_validation_handler_returns_sanitized_errors(
    validation_exception_app,
    path,
):
    with TestClient(validation_exception_app) as client:
        response = client.post(
            path,
            json={"password": 123456789},
        )

    assert response.status_code == 422
    assert response.headers.get_list("cache-control") == ["no-store"]
    assert response.json() == {
        "detail": [
            {
                "type": "string_type",
                "loc": ["body", "password"],
                "msg": "Value must be a string",
            }
        ]
    }

    assert "123456789" not in response.text


@pytest.mark.parametrize(
    ("path", "expected_cache_control"),
    [
        ("/api/v1/authentication/example", "no-store"),
        ("/api/v1/auth-example/example", "no-store"),
        ("/api/v1/profiles/example", "no-store"),
        ("/api/v10/auth/example", None),
        ("/example", None),
    ],
)
def test_non_auth_validation_handler_preserves_default_response(
    validation_exception_app,
    path,
    expected_cache_control,
):
    with TestClient(validation_exception_app) as client:
        response = client.post(
            path,
            json={"password": 123456789},
        )

    assert response.status_code == 422
    assert response.headers.get("cache-control") == expected_cache_control
    assert response.json() == {
        "detail": [
            {
                "type": "string_type",
                "loc": ["body", "password"],
                "msg": "Input should be a valid string",
                "input": 123456789,
            }
        ]
    }


def test_auth_validation_handler_sanitizes_synthetic_errors(
    validation_exception_app,
):
    with TestClient(validation_exception_app) as client:
        response = client.get(
            "/api/v1/auth/synthetic-validation-error",
        )

    assert response.status_code == 422
    assert response.headers.get_list("cache-control") == ["no-store"]
    assert response.json() == {
        "detail": [
            {
                "type": "validation_error",
                "loc": ["body"],
                "msg": "Invalid request value",
            }
        ]
    }

    assert "Secret" not in response.text


def test_internal_pydantic_validation_error_remains_server_error(
    validation_exception_app,
):
    with TestClient(
        validation_exception_app,
        raise_server_exceptions=False,
    ) as client:
        response = client.get(
            "/api/v1/auth/non-request-validation-error",
        )

    assert response.status_code == 500
    assert response.headers.get_list("cache-control") == ["no-store"]
    assert response.headers["content-type"] == "text/plain; charset=utf-8"
    assert response.text == "Internal Server Error"


def test_auth_validation_handler_preserves_multiple_errors(
    validation_exception_app,
):
    from pydantic import BaseModel

    class RegistrationPayload(BaseModel):
        email: str
        password: str

    @validation_exception_app.post("/api/v1/auth/multiple-errors")
    async def validate_registration(payload: RegistrationPayload):
        return payload

    with TestClient(validation_exception_app) as client:
        response = client.post(
            "/api/v1/auth/multiple-errors",
            json={"password": 123456789},
        )

    assert response.status_code == 422
    assert response.headers.get_list("cache-control") == ["no-store"]
    assert response.json() == {
        "detail": [
            {
                "type": "missing",
                "loc": ["body", "email"],
                "msg": "Field required",
            },
            {
                "type": "string_type",
                "loc": ["body", "password"],
                "msg": "Value must be a string",
            },
        ]
    }

    assert "123456789" not in response.text


def test_auth_validation_handler_sanitizes_malformed_json(
    validation_exception_app,
):
    with TestClient(validation_exception_app) as client:
        response = client.post(
            "/api/v1/auth/example",
            content='{"password": "SecretPassword123",',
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

    assert "SecretPassword123" not in response.text
