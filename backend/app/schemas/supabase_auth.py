"""Internal validation contracts for successful Supabase Auth replies.

The Supabase client validates the subset of provider fields used locally and
translates parsing failures into an invalid upstream response error. Additional
provider fields are ignored.
"""

from uuid import UUID
from datetime import datetime
from pydantic import BaseModel, Field


# Provider identity returned by signup and user lookup and nested in sessions.
# The UUID links to the local account. Other fields default to null if absent.
class SupabaseUser(BaseModel):
    id: UUID
    # Provider email and confirmation timestamp are needed for login recovery.
    # The email is a plain string, separate from the public TUM email check.
    email: str | None = None
    # Registration treats an explicit empty identity list as a no-op. Missing
    # or null identities remain None. Individual identity objects are untyped.
    identities: list[dict] | None = None
    email_confirmed_at: datetime | None = None


# Provider response for verification, login and refresh. Requires nonempty
# access and refresh token strings, a positive lifetime in seconds, the
# provider's token type string and the associated identity. Local account
# checks and cookie construction happen after this response is parsed.
class SupabaseSessionResponse(BaseModel):
    access_token: str = Field(min_length=1)
    refresh_token: str = Field(min_length=1)
    expires_in: int = Field(gt=0)
    token_type: str
    user: SupabaseUser
