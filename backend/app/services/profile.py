from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import APIError, ErrorCode
from app.core.profile import is_profile_complete
from app.enums.user import UserRole
from app.models.profile import Profile
from app.schemas.profile import ProfileResponse, ProfileUpdate


async def get_profile(
    session: AsyncSession,
    user_id: UUID,
) -> Profile:
    profile = await session.get(Profile, user_id)

    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Profile not found",
        )

    return profile


async def update_profile(
    session: AsyncSession,
    user_id: UUID,
    payload: ProfileUpdate,
    *,
    role: UserRole,
) -> ProfileResponse:
    profile = await session.get(
        Profile,
        user_id,
        populate_existing=True,
        with_for_update=True,
    )

    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Profile not found",
        )

    changes = payload.model_dump(exclude_unset=True)

    if role != UserRole.ADMIN and is_profile_complete(profile):
        required_fields = (
            "degree_program",
            "degree_level",
            "semester",
            "native_language",
        )
        if any(
            field in changes and changes[field] is None for field in required_fields
        ):
            raise APIError(ErrorCode.REQUIRED_PROFILE_FIELDS_CANNOT_BE_CLEARED)

    for field, value in changes.items():
        setattr(profile, field, value)

    await session.commit()
    await session.refresh(profile)

    return ProfileResponse.model_validate(profile)
