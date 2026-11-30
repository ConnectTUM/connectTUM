from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict


class GroupMemberResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    group_id: UUID
    user_id: UUID
    joined_at: datetime
