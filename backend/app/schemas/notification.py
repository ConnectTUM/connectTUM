"""In-app notification and optional push subscription API contracts."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

MAX_OFFSET = 2_147_483_647


# Query for GET /notifications. Limit is a page size from 1 to 100. Offset
# counts rows to skip and is bounded to a signed 32-bit nonnegative value.
class PageParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    limit: int = Field(default=20, ge=1, le=100)
    offset: int = Field(default=0, ge=0, le=MAX_OFFSET)


# Typed view of a stored JSONB payload. The proposal reference is required.
# A result group ID and proposal deadline may be absent or null. Expiry is
# time-zone-aware when present. The schema validates the IDs' shape only.
class NotificationPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    proposal_id: UUID
    group_id: UUID | None = None
    expires_at: AwareDatetime | None = None


# In-app event returned by list and mark-read operations. The service
# validates the stored payload and scopes access to the recipient. The event
# kind is a string such as a NotificationKind code. Both timestamps are
# time-zone-aware when present, and read_at is null until acknowledgement.
class NotificationResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: UUID
    kind: str
    payload: NotificationPayload
    created_at: AwareDatetime
    read_at: AwareDatetime | None = None


# The service returns a newest-first page plus the count of all unread
# notifications for the recipient, including items outside this page.
class NotificationPage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[NotificationResponse]
    unread_count: int


# PATCH acknowledges reading an existing notification. The contract declares
# the true literal using Pydantic's standard literal validation. The service
# scopes the update to the recipient and preserves the first read time.
class NotificationReadUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    read: Literal[True]


# Required browser push key material, with an encoded P-256 public key and
# authentication secret. This model checks text lengths. It preserves the
# submitted strings and performs no decoding or cryptographic checks.
class PushSubscriptionKeys(BaseModel):
    model_config = ConfigDict(extra="forbid")

    p256dh: str = Field(min_length=1, max_length=255)
    auth: str = Field(min_length=1, max_length=255)


# Request for the optional push subscription registration route. Endpoint is
# nonempty length-bounded text. The service checks HTTPS and the host policy,
# then enforces ownership when inserting or rotating keys. Sending depends
# on delivery configuration and a registered sender.
class PushSubscriptionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    endpoint: str = Field(min_length=1, max_length=2048)
    keys: PushSubscriptionKeys


# Registration returns the subscription ID used for deletion and its stored
# creation instant. Key rotations retain the ID and original timestamp.
class PushSubscriptionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    created_at: datetime
