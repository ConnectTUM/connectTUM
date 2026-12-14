"""Check general settings defaults, overrides and validation.

Fresh Settings instances disable dotenv input. Cases distinguish boolean
parsing, positive cookie lifetimes and canonical HTTP origins from malformed
or noncanonical alternatives. They do not test deployed configuration.
"""

import pytest
from pydantic import ValidationError

from app.core.config import Settings


@pytest.fixture(autouse=True)
def isolate_settings_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    """Remove inherited settings for the fields under test.

    Pytest restores the environment after each case. Each fresh Settings
    instance also disables dotenv.
    """
    monkeypatch.delenv("REFRESH_COOKIE_SECURE", raising=False)
    monkeypatch.delenv("REFRESH_COOKIE_MAX_AGE_SECONDS", raising=False)
    monkeypatch.delenv("FRONTEND_URL", raising=False)


def test_refresh_cookie_is_secure_by_default() -> None:
    settings = Settings(_env_file=None)

    assert settings.refresh_cookie_secure is True


def test_refresh_cookie_default_max_age() -> None:
    settings = Settings(_env_file=None)

    assert settings.refresh_cookie_max_age_seconds == 2_592_000


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("true", True),
        ("false", False),
    ],
)
def test_refresh_cookie_secure_environment_override(
    monkeypatch: pytest.MonkeyPatch,
    value: str,
    expected: bool,
) -> None:
    monkeypatch.setenv("REFRESH_COOKIE_SECURE", value)

    settings = Settings(_env_file=None)

    assert settings.refresh_cookie_secure is expected


def test_refresh_cookie_max_age_environment_override(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("REFRESH_COOKIE_MAX_AGE_SECONDS", "86400")

    settings = Settings(_env_file=None)

    assert settings.refresh_cookie_max_age_seconds == 86400


@pytest.mark.parametrize("value", ["0", "-1"])
def test_refresh_cookie_rejects_non_positive_max_age(
    monkeypatch: pytest.MonkeyPatch,
    value: str,
) -> None:
    monkeypatch.setenv("REFRESH_COOKIE_MAX_AGE_SECONDS", value)

    with pytest.raises(
        ValidationError,
        match="refresh_cookie_max_age_seconds",
    ):
        Settings(_env_file=None)


def test_refresh_cookie_rejects_invalid_secure_setting(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("REFRESH_COOKIE_SECURE", "invalid")

    with pytest.raises(
        ValidationError,
        match="refresh_cookie_secure",
    ):
        Settings(_env_file=None)


def test_refresh_cookie_rejects_invalid_max_age(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("REFRESH_COOKIE_MAX_AGE_SECONDS", "invalid")

    with pytest.raises(
        ValidationError,
        match="refresh_cookie_max_age_seconds",
    ):
        Settings(_env_file=None)


def test_frontend_url_default():
    settings = Settings(_env_file=None)

    assert settings.frontend_url == "http://localhost:4200"


@pytest.mark.parametrize(
    "origin",
    [
        "http://localhost:4200",
        "http://127.0.0.1:4200",
        "https://connecttum.example.com",
        "https://connecttum.example.com:8443",
        "http://[::1]:4200",
    ],
)
def test_frontend_url_accepts_valid_origins(
    monkeypatch: pytest.MonkeyPatch,
    origin: str,
):
    monkeypatch.setenv("FRONTEND_URL", origin)

    settings = Settings(_env_file=None)

    assert settings.frontend_url == origin


# Group invalid URL syntax with valid-looking URLs that are unsuitable as
# canonical Origin values, including credentials, path delimiters, explicit
# default ports and noncanonical casing.
@pytest.mark.parametrize(
    "origin",
    [
        "",
        "null",
        "*",
        "localhost:4200",
        "ftp://localhost",
        "http://",
        "http://localhost:4200/",
        "http://localhost:4200/settings",
        "http://localhost:4200?tab=profile",
        "http://localhost:4200#profile",
        "http://localhost:4200?",
        "http://localhost:4200#",
        "http://user:password@localhost:4200",
        "http://localhost:invalid",
        "http://localhost:65536",
        "http://localhost:0",
        "http://localhost:",
        "http://localhost:80",
        "https://connecttum.example.com:443",
        " http://localhost:4200",
        "http://localhost:4200 ",
        "http://LOCALHOST:4200",
        "HTTPS://connecttum.example.com",
    ],
)
def test_frontend_url_rejects_invalid_origins(
    monkeypatch: pytest.MonkeyPatch,
    origin: str,
):
    monkeypatch.setenv("FRONTEND_URL", origin)

    with pytest.raises(
        ValidationError,
        match="frontend_url",
    ):
        Settings(_env_file=None)
