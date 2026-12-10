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
