
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

MAX_OFFSET = 2_147_483_647


class PageParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    limit: int = Field(default=20, ge=1, le=100)
    offset: int = Field(default=0, ge=0, le=MAX_OFFSET)


class NotificationPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    proposal_id: UUID
    group_id: UUID | None = None
    expires_at: AwareDatetime | None = None


class NotificationResponse(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: UUID
    kind: str
    payload: NotificationPayload
    created_at: AwareDatetime
    read_at: AwareDatetime | None = None


class NotificationPage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[NotificationResponse]
    unread_count: int

class NotificationReadUpdate(BaseModel):

    model_config = ConfigDict(extra="forbid")

    read: Literal[True]


class PushSubscriptionKeys(BaseModel):
    model_config = ConfigDict(extra="forbid")

    p256dh: str = Field(min_length=1, max_length=255)
    auth: str = Field(min_length=1, max_length=255)


class PushSubscriptionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    endpoint: str = Field(min_length=1, max_length=2048)
    keys: PushSubscriptionKeys

class PushSubscriptionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    created_at: datetime
