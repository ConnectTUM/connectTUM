"""Check trusted Origin enforcement in a small FastAPI app.

The protected probe exercises the dependency and error handler for missing,
foreign, malformed and repeated origins. An unprotected probe checks route scope.
A handler-side flag verifies that a rejected request never reaches the
protected handler. These cases isolate Origin checks from CORS and browser
cookie enforcement.
"""

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from app.core.config import settings
from app.core.csrf import require_trusted_origin
from app.core.exceptions import register_exception_handlers


TRUSTED_ORIGIN = "http://localhost:4200"


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch):
    """Build a fresh app with protected and unprotected probes."""
    monkeypatch.setattr(
        settings,
        "frontend_url",
        TRUSTED_ORIGIN,
    )

    app = FastAPI()

    register_exception_handlers(app)

    @app.post(
        "/protected",
        dependencies=[Depends(require_trusted_origin)],
    )
    async def protected():
        return {"status": "ok"}

    @app.get("/unprotected")
    async def unprotected():
        return {"status": "ok"}

    with TestClient(app) as test_client:
        yield test_client


def test_trusted_origin_is_allowed(client: TestClient):
    response = client.post(
        "/protected",
        headers={"Origin": TRUSTED_ORIGIN},
    )

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_missing_origin_is_rejected(client: TestClient):
    response = client.post("/protected")

    assert response.status_code == 403
    assert response.json() == {
        "code": "UNTRUSTED_ORIGIN",
        "detail": "Untrusted request origin",
    }


# Cover wrong scheme, host and port, non-origin URL components, and compound
# header values that include a trusted origin.
@pytest.mark.parametrize(
    "origin",
    [
        "",
        "null",
        "*",
        "https://malicious.example.com",
        "http://localhost:8000",
        "https://localhost:4200",
        "http://127.0.0.1:4200",
        "http://localhost:4200/",
        "http://localhost:4200/settings",
        "http://localhost:4200.evil.example.com",
        "http://localhost:4200 https://malicious.example.com",
        "http://localhost:4200, https://malicious.example.com",
    ],
)
def test_untrusted_origin_is_rejected(
    client: TestClient,
    origin: str,
):
    response = client.post(
        "/protected",
        headers={"Origin": origin},
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "UNTRUSTED_ORIGIN",
        "detail": "Untrusted request origin",
    }


def test_origin_header_name_is_case_insensitive(
    client: TestClient,
):
    response = client.post(
        "/protected",
        headers={"oRiGiN": TRUSTED_ORIGIN},
    )

    assert response.status_code == 200


def test_production_origin_is_allowed(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
):
    production_origin = "https://connecttum.example.com"

    monkeypatch.setattr(
        settings,
        "frontend_url",
        production_origin,
    )

    response = client.post(
        "/protected",
        headers={"Origin": production_origin},
    )

    assert response.status_code == 200


def test_unprotected_endpoint_does_not_require_origin(
    client: TestClient,
):
    response = client.get("/unprotected")

    assert response.status_code == 200


def test_duplicate_trusted_origins_are_rejected(
    client: TestClient,
):
    response = client.post(
        "/protected",
        headers=[
            ("Origin", TRUSTED_ORIGIN),
            ("Origin", TRUSTED_ORIGIN),
        ],
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "UNTRUSTED_ORIGIN",
        "detail": "Untrusted request origin",
    }


def test_conflicting_origins_are_rejected(
    client: TestClient,
):
    response = client.post(
        "/protected",
        headers=[
            ("Origin", TRUSTED_ORIGIN),
            ("Origin", "https://malicious.example.com"),
        ],
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "UNTRUSTED_ORIGIN",
        "detail": "Untrusted request origin",
    }


def test_development_origin_is_rejected_in_production(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(
        settings,
        "frontend_url",
        "https://connecttum.example.com",
    )

    response = client.post(
        "/protected",
        headers={"Origin": TRUSTED_ORIGIN},
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "UNTRUSTED_ORIGIN",
        "detail": "Untrusted request origin",
    }


def test_rejected_origin_prevents_endpoint_execution(
    client: TestClient,
):
    executed = False

    @client.app.post(
        "/side-effect",
        dependencies=[Depends(require_trusted_origin)],
    )
    async def side_effect():
        nonlocal executed

        executed = True

        return {"status": "ok"}

    response = client.post(
        "/side-effect",
        headers={"Origin": "https://malicious.example.com"},
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "UNTRUSTED_ORIGIN",
        "detail": "Untrusted request origin",
    }
    assert executed is False
