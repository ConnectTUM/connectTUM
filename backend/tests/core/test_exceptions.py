from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError, SQLAlchemyError

from app.main import app
from app.services import auth
from app.core.config import settings


@pytest.mark.parametrize(
    ("exception", "status_code", "detail"),
    [
        (
            OperationalError(
                "SELECT * FROM users",
                {},
                Exception("Sensitive connection information"),
            ),
            503,
            "Database temporarily unavailable",
        ),
        (
            SQLAlchemyError("Sensitive database information"),
            500,
            "An internal database error occurred",
        ),
    ],
)
def test_database_exception_handler(monkeypatch, exception, status_code, detail):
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
    assert response.json() == {"detail": detail}
    assert "Sensitive" not in response.text
    assert "SELECT" not in response.text
