import pytest
from pydantic import ValidationError

from app.core.config import Settings


@pytest.fixture(autouse=True)
def isolate_refresh_cookie_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("REFRESH_COOKIE_SECURE", raising=False)
    monkeypatch.delenv("REFRESH_COOKIE_MAX_AGE_SECONDS", raising=False)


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
