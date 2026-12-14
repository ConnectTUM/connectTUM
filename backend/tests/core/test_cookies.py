"""Check refresh cookie attributes, extraction and deletion at the HTTP layer.

Synthetic requests distinguish missing, empty and unrelated cookies.
Response checks pin scope, HttpOnly, SameSite, Secure and age, including
the attributes used when expiring the cookie. Browser enforcement is outside
these helper checks.
"""

from http.cookies import SimpleCookie

import pytest
from fastapi import Request, Response

from app.core.config import settings
from app.core.cookies import (
    REFRESH_COOKIE_NAME,
    REFRESH_COOKIE_PATH,
    clear_refresh_cookie,
    get_refresh_cookie,
    set_refresh_cookie,
)


@pytest.fixture(autouse=True)
def configure_cookie_settings(monkeypatch: pytest.MonkeyPatch):
    """Pin cookie policy on the shared settings object for one test."""
    monkeypatch.setattr(settings, "refresh_cookie_secure", True)
    monkeypatch.setattr(
        settings,
        "refresh_cookie_max_age_seconds",
        2_592_000,
    )


def parse_response_cookie(response: Response):
    """Parse Set-Cookie into a structure with individual attributes."""
    cookies = SimpleCookie()
    cookies.load(response.headers["set-cookie"])

    return cookies[REFRESH_COOKIE_NAME]


def create_request(cookie_header: str | None = None) -> Request:
    """Supply a raw Cookie header without routing an HTTP request."""
    headers = []

    if cookie_header is not None:
        headers.append(
            (b"cookie", cookie_header.encode("ascii")),
        )

    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/v1/auth/refresh",
            "headers": headers,
        }
    )


def test_refresh_cookie_name():
    assert REFRESH_COOKIE_NAME == "connecttum_refresh_token"


def test_refresh_cookie_path():
    assert REFRESH_COOKIE_PATH == "/api/v1/auth"


def test_set_refresh_cookie_stores_token():
    response = Response()

    set_refresh_cookie(response, "test-refresh-token")

    cookie = parse_response_cookie(response)

    assert cookie.value == "test-refresh-token"


def test_set_refresh_cookie_is_http_only():
    response = Response()

    set_refresh_cookie(response, "test-refresh-token")

    cookie = parse_response_cookie(response)

    assert cookie["httponly"] is True


def test_set_refresh_cookie_is_secure_when_enabled():
    response = Response()

    set_refresh_cookie(response, "test-refresh-token")

    cookie = parse_response_cookie(response)

    assert cookie["secure"] is True


def test_set_refresh_cookie_is_not_secure_when_disabled(
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(settings, "refresh_cookie_secure", False)

    response = Response()

    set_refresh_cookie(response, "test-refresh-token")

    cookie = parse_response_cookie(response)

    assert not cookie["secure"]


def test_set_refresh_cookie_uses_strict_same_site():
    response = Response()

    set_refresh_cookie(response, "test-refresh-token")

    cookie = parse_response_cookie(response)

    assert cookie["samesite"] == "strict"


def test_set_refresh_cookie_uses_authentication_path():
    response = Response()

    set_refresh_cookie(response, "test-refresh-token")

    cookie = parse_response_cookie(response)

    assert cookie["path"] == "/api/v1/auth"


def test_set_refresh_cookie_is_host_only():
    response = Response()

    set_refresh_cookie(response, "test-refresh-token")

    cookie = parse_response_cookie(response)

    assert not cookie["domain"]


def test_set_refresh_cookie_uses_configured_max_age():
    response = Response()

    set_refresh_cookie(response, "test-refresh-token")

    cookie = parse_response_cookie(response)

    assert cookie["max-age"] == "2592000"


def test_set_refresh_cookie_supports_custom_max_age(
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(
        settings,
        "refresh_cookie_max_age_seconds",
        86400,
    )

    response = Response()

    set_refresh_cookie(response, "test-refresh-token")

    cookie = parse_response_cookie(response)

    assert cookie["max-age"] == "86400"


def test_get_refresh_cookie_returns_token():
    request = create_request(
        f"{REFRESH_COOKIE_NAME}=test-refresh-token",
    )

    assert get_refresh_cookie(request) == "test-refresh-token"


def test_get_refresh_cookie_returns_none_when_missing():
    request = create_request()

    assert get_refresh_cookie(request) is None


def test_get_refresh_cookie_ignores_unrelated_cookies():
    request = create_request(
        "theme=dark; language=de",
    )

    assert get_refresh_cookie(request) is None


def test_get_refresh_cookie_with_multiple_cookies():
    request = create_request(
        f"theme=dark; {REFRESH_COOKIE_NAME}=test-refresh-token; language=de",
    )

    assert get_refresh_cookie(request) == "test-refresh-token"


def test_get_refresh_cookie_returns_empty_value():
    request = create_request(
        f"{REFRESH_COOKIE_NAME}=",
    )

    assert get_refresh_cookie(request) == ""


def test_clear_refresh_cookie_removes_token_value():
    response = Response()

    clear_refresh_cookie(response)

    cookie = parse_response_cookie(response)

    assert cookie.value == ""


def test_clear_refresh_cookie_sets_zero_max_age():
    response = Response()

    clear_refresh_cookie(response)

    cookie = parse_response_cookie(response)

    assert cookie["max-age"] == "0"


def test_clear_refresh_cookie_sets_expiration():
    response = Response()

    clear_refresh_cookie(response)

    cookie = parse_response_cookie(response)

    assert cookie["expires"]


def test_clear_refresh_cookie_preserves_cookie_path():
    response = Response()

    clear_refresh_cookie(response)

    cookie = parse_response_cookie(response)

    assert cookie["path"] == "/api/v1/auth"


def test_clear_refresh_cookie_preserves_host_only_scope():
    response = Response()

    clear_refresh_cookie(response)

    cookie = parse_response_cookie(response)

    assert not cookie["domain"]


def test_clear_refresh_cookie_preserves_http_only():
    response = Response()

    clear_refresh_cookie(response)

    cookie = parse_response_cookie(response)

    assert cookie["httponly"] is True


def test_clear_refresh_cookie_preserves_same_site():
    response = Response()

    clear_refresh_cookie(response)

    cookie = parse_response_cookie(response)

    assert cookie["samesite"] == "strict"


@pytest.mark.parametrize("secure", [True, False])
def test_clear_refresh_cookie_respects_secure_configuration(
    monkeypatch: pytest.MonkeyPatch,
    secure: bool,
):
    monkeypatch.setattr(settings, "refresh_cookie_secure", secure)

    response = Response()

    clear_refresh_cookie(response)

    cookie = parse_response_cookie(response)

    assert bool(cookie["secure"]) is secure
