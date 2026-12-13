from datetime import timedelta

import pytest
from fastapi.exceptions import RequestValidationError

from app.core.matching_config import MatchingSettings
from app.services.notification_delivery import (
    backoff,
    configured_channels,
    sanitize_error,
)
from app.services.push_subscription import validate_push_endpoint


def test_no_sender_is_configured_by_default():
    assert configured_channels() == frozenset()


def test_exponential_backoff_is_capped():
    settings = MatchingSettings(
        delivery_base_backoff_seconds=30, delivery_max_backoff_seconds=100
    )
    assert backoff(1, settings) == timedelta(seconds=30)
    assert backoff(2, settings) == timedelta(seconds=60)
    assert backoff(5, settings) == timedelta(seconds=100)


def test_errors_are_sanitized_and_truncated():
    assert sanitize_error("bad\nline\x00" + "x" * 500) == ("badline" + "x" * 193)
    assert sanitize_error(None) is None


@pytest.mark.parametrize(
    "endpoint",
    [
        "https://fcm.googleapis.com/fcm/send/abc",
        "https://updates.push.services.mozilla.com/wpush/v2/abc",
        "https://web.push.apple.com/abc",
        "https://wns2-par02p.notify.windows.com/w/?token=abc",
    ],
)
def test_trusted_push_endpoints(endpoint):
    assert validate_push_endpoint(endpoint) == endpoint


@pytest.mark.parametrize(
    "endpoint",
    [
        "http://fcm.googleapis.com/fcm/send/abc",  # not HTTPS
        "https://127.0.0.1/push",  # IP literal
        "https://[::1]/push",
        "https://user:pw@fcm.googleapis.com/x",  # credentials
        "https://fcm.googleapis.com:8443/x",  # non-default port
        "https://evil.example.com/push",  # untrusted host
        "https://fcm.googleapis.com.evil.com/x",  # suffix trick
        "https://localhost/push",
    ],
)
def test_rejected_push_endpoints(endpoint):
    with pytest.raises(RequestValidationError):
        validate_push_endpoint(endpoint)
