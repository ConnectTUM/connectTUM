from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.auth import get_current_user
from app.core.errors import APIError, ErrorCode
from app.core.profile import is_profile_complete
from app.db.session import get_db
from app.enums.user import UserRole
from app.models.profile import Profile
from app.models.user import User


async def require_complete_profile(
    current_user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db)],
) -> User:
    if current_user.role == UserRole.ADMIN:
        return current_user

    profile = await session.get(Profile, current_user.id)

    if profile is None or not is_profile_complete(profile):
        raise APIError(ErrorCode.PROFILE_COMPLETION_REQUIRED)

    return current_user
