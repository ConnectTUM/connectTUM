from uuid import UUID
from datetime import datetime
from pydantic import BaseModel, Field


class SupabaseUser(BaseModel):
    id: UUID
    email: str | None = None
    identities: list[dict] | None = None
    email_confirmed_at: datetime | None = None


class SupabaseSessionResponse(BaseModel):
    access_token: str = Field(min_length=1)
    refresh_token: str = Field(min_length=1)
    expires_in: int = Field(gt=0)
    token_type: str
    user: SupabaseUser
