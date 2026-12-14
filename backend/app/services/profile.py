"""Read and update profiles using the caller's database session.

The profile primary key is also the owning user's foreign key. The HTTP
handlers supply the authenticated account ID and stored application role.
Profile creation belongs to app.services.auth.finalize_registration.
Sign-up stores validated names on a pending registration. Successful
verification or eligible login recovery commits the new user, a names-only
profile with the same UUID and deletion of the pending registration together.

The database requires both names and enforces the owning foreign key.
It permits accounts without a profile and profiles with null academic or
language fields. Completeness is an application rule.
"""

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
    """Fetch the existing profile row for an account.

    Args:
        session: Request session used for the read.
        user_id: Owning account ID resolved by the caller.

    Returns:
        The ORM row for response validation by the caller.

    Raises:
        HTTPException: HTTP 404 with detail "Profile not found" if the
            account has no profile row.
        SQLAlchemyError: If the lookup fails.
    """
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
    """Patch an existing profile and construct its response after commit.

    Reload the row under FOR UPDATE before checking completeness so competing
    patches use the current stored values. A later patch can overwrite fields
    supplied by an earlier patch because clients supply no row version.

    ProfileUpdate trims strings, applies length and semester bounds, and
    rejects blank names, degree program, degree level and native language
    when supplied as text. It rejects explicit null names. Degree program,
    degree level and language labels are free text. The request schema
    validates learning language entries, which the database stores as JSONB.

    Omitted fields keep their values. An accepted null clears a nullable
    field. A supplied learning language list replaces the whole JSONB value.
    An empty list stores an empty array, and null stores SQL NULL.

    Commit and refresh even for an empty patch. The lock ends at commit, so
    the refresh can see a later write. The request session dependency rolls
    back the active transaction on exceptions that propagate out of the
    route. Failures during refresh or response validation occur after commit,
    so the profile changes can already be durable.

    Args:
        session: Request session whose transaction this service commits.
        user_id: Owning account ID resolved by the caller.
        payload: Validated partial update that tracks which fields were supplied.
        role: Application role of the authenticated account.

    Returns:
        The validated profile response built from refreshed attributes.

    Raises:
        HTTPException: HTTP 404 with detail "Profile not found" if the
            account has no profile row.
        APIError: HTTP 409 with REQUIRED_PROFILE_FIELDS_CANNOT_BE_CLEARED
            if a complete non-admin profile receives an explicit null for
            degree program, degree level, semester or native language.
        SQLAlchemyError: If row loading, persistence or refresh fails.
            The shared handlers map OperationalError to DATABASE_UNAVAILABLE
            (503) and other SQLAlchemy errors to DATABASE_ERROR (500).
        ValidationError: If the refreshed row fails response validation,
            such as when stored learning languages have an invalid shape.
            The application returns its generic HTTP 500 response.
    """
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

    # Evaluate the stored profile before applying any field. Incomplete
    # profiles and admins may clear these four fields. The name validator
    # applies to every PATCH regardless of role.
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
