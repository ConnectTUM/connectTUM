from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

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
) -> ProfileResponse:
    profile = await get_profile(session, user_id)

    changes = payload.model_dump(exclude_unset=True)

    for field, value in changes.items():
        setattr(profile, field, value)

    await session.commit()
    await session.refresh(profile)

    return ProfileResponse.model_validate(profile)
