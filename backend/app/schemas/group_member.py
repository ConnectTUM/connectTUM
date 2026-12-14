"""Response contract for listing group members and joining a group."""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict


# Reads the required membership, group and user UUIDs from the ORM row.
# joined_at is the database-assigned join instant. These fields describe
# membership after the route and service have handled access and capacity.
class GroupMemberResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    group_id: UUID
    user_id: UUID
    joined_at: datetime
