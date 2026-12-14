"""Enforce profile completeness on routes that opt in to onboarding checks.

Group, matching, notification and enabled push subscription routes use this
dependency. Profile routes use get_current_user directly so authenticated
accounts can fill in missing fields.
"""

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
    """Return the authenticated user once the profile requirement is satisfied.

    get_current_user checks account restrictions before this dependency runs
    for either role. Administrators skip the profile lookup even when their
    profile is absent or incomplete. Resource-specific authorization remains
    with the caller.

    Args:
        current_user: Local account resolved from the bearer token and
            checked for account restrictions by get_current_user.
        session: Shared request session used for a read by account primary key
            without a row lock.

    Returns:
        The same user for an administrator or a user with a complete profile.

    Raises:
        APIError: HTTP 403 with code PROFILE_COMPLETION_REQUIRED and detail
            "Complete your profile before continuing" for a non-admin whose
            profile is missing or incomplete.
        SQLAlchemyError: If the profile lookup fails.
    """
    if current_user.role == UserRole.ADMIN:
        return current_user

    profile = await session.get(Profile, current_user.id)

    if profile is None or not is_profile_complete(profile):
        raise APIError(ErrorCode.PROFILE_COMPLETION_REQUIRED)

    return current_user
