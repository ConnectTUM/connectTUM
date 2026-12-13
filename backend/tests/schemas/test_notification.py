from datetime import UTC, datetime
from uuid import uuid4

import pytest
from pydantic import ValidationError

from app.schemas.notification import (
    NotificationPayload,
    NotificationReadUpdate,
    PageParams,
    PushSubscriptionCreate,
)


def test_read_true_only():
    assert NotificationReadUpdate(read=True).read is True
    for body in ({"read": False}, {}, {"read": True, "extra": 1}):
        with pytest.raises(ValidationError):
            NotificationReadUpdate(**body)


@pytest.mark.parametrize(
    "params", [{"limit": 0}, {"limit": 101}, {"offset": -1}, {"unknown": 1}]
)
def test_page_bounds(params):
    with pytest.raises(ValidationError):
        PageParams(**params)


def test_payload_requires_aware_expiry():
    proposal = uuid4()
    payload = NotificationPayload(
        proposal_id=proposal, expires_at=datetime(2026, 12, 14, tzinfo=UTC)
    )
    assert payload.group_id is None
    with pytest.raises(ValidationError):
        NotificationPayload(proposal_id=proposal, expires_at=datetime(2026, 12, 14))


def test_push_subscription_shape():
    body = {
        "endpoint": "https://fcm.googleapis.com/fcm/send/abc",
        "keys": {"p256dh": "key", "auth": "secret"},
    }
    assert PushSubscriptionCreate(**body).keys.auth == "secret"
    with pytest.raises(ValidationError):
        PushSubscriptionCreate(**(body | {"expirationTime": None}))
