from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.schemas.profile import ProfileResponse, ProfileUpdate
from app.services import profile

# Both /api/v1/profiles/me operations require bearer authentication and local
# account status checks. get_current_user resolves the bearer through Supabase
# and loads the local account by provider UUID. The profile lookup uses that
# account's primary key. These routes also serve accounts with incomplete
# profiles so users can read their profile and complete onboarding. Missing
# or invalid bearer credentials return a structured 401 with a Bearer
# challenge. An absent local account, ban or active suspension returns 403.
router = APIRouter(prefix="/profiles", tags=["Profiles"])


# Build the response from ORM attributes, including the computed is_complete
# flag and the persistence timestamps. A missing row returns HTTP 404 with
# a string detail, "Profile not found".
@router.get("/me", response_model=ProfileResponse)
async def get_my_profile(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db)],
) -> ProfileResponse:
    result = await profile.get_profile(session, current_user.id)

    return ProfileResponse.model_validate(result)


# ProfileUpdate handles trimming, field validation and rejection of extra keys.
# Invalid input uses FastAPI's standard 422 detail list. The service receives
# the role from the authenticated account and can return a structured 409
# when a complete non-admin profile would lose a required field.
@router.patch("/me", response_model=ProfileResponse)
async def update_my_profile(
    payload: ProfileUpdate,
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db)],
) -> ProfileResponse:
    return await profile.update_profile(
        session,
        current_user.id,
        payload,
        role=current_user.role,
    )
