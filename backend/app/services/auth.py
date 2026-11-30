from datetime import datetime, timedelta, timezone
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.schemas.supabase_auth import SupabaseUser
from app.enums.user import UserStatus
from app.models.pending_registration import PendingRegistration
from app.models.profile import Profile
from app.models.user import User
from app.schemas.auth import (
    AuthResponse,
    LoginRequest,
    RegisterRequest,
    ResendCodeRequest,
    VerifyEmailRequest,
    RefreshTokenRequest,
)
from app.services import supabase_auth
from sqlalchemy.dialects.postgresql import insert
from app.core.config import settings


def pending_expiration() -> datetime:
    return datetime.now(timezone.utc) + timedelta(
        seconds=settings.otp_expiration_seconds,
    )


async def finalize_registration(
    session: AsyncSession,
    pending: PendingRegistration,
) -> User:
    user = User(
        id=pending.auth_user_id,
        email=pending.email,
    )

    profile = Profile(
        id=pending.auth_user_id,
        first_name=pending.first_name,
        last_name=pending.last_name,
        user=user,
    )

    session.add_all([user, profile])
    await session.delete(pending)
    await session.commit()

    return user


async def recover_registration(
    session: AsyncSession,
    auth_user: SupabaseUser,
) -> User:
    if auth_user.email is None or auth_user.email_confirmed_at is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Complete account verification before continuing",
        )

    pending = await session.get(
        PendingRegistration,
        auth_user.email.lower(),
        with_for_update=True,
    )

    user = await session.get(User, auth_user.id)

    if user is not None:
        return user

    if pending is None or pending.auth_user_id != auth_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Complete account verification before continuing",
        )

    return await finalize_registration(session, pending)


async def register(
    session: AsyncSession,
    payload: RegisterRequest,
) -> dict:
    response = {
        "detail": "Verification code sent if the account is available",
        "expires_in_seconds": settings.otp_expiration_seconds,
    }

    existing = await session.scalar(select(User).where(User.email == payload.email))

    if existing is not None:
        return response

    pending = await session.get(PendingRegistration, payload.email)

    if pending is not None:
        return response

    auth_user = await supabase_auth.signup(
        payload.email,
        payload.password,
    )

    if auth_user.identities == []:
        return response

    statement = (
        insert(PendingRegistration)
        .values(
            email=payload.email,
            auth_user_id=auth_user.id,
            first_name=payload.first_name,
            last_name=payload.last_name,
            expires_at=pending_expiration(),
        )
        .on_conflict_do_nothing(
            index_elements=[PendingRegistration.email],
        )
    )

    await session.execute(statement)
    await session.commit()

    return response


async def verify_email(
    session: AsyncSession,
    payload: VerifyEmailRequest,
) -> AuthResponse:
    pending = await session.get(
        PendingRegistration,
        payload.email,
        with_for_update=True,
    )

    if pending is None or pending.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired verification code",
        )

    verification = await supabase_auth.verify_email(
        payload.email,
        payload.code,
    )

    if verification.user.id != pending.auth_user_id:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Invalid authentication service response",
        )

    response = AuthResponse.model_validate(
        verification,
        from_attributes=True,
    )

    await finalize_registration(session, pending)

    return response


async def resend_code(
    session: AsyncSession,
    payload: ResendCodeRequest,
) -> dict:
    response = {
        "detail": "Verification code sent if the account is available",
        "expires_in_seconds": settings.otp_expiration_seconds,
    }

    pending = await session.get(
        PendingRegistration,
        payload.email,
        with_for_update=True,
    )

    if pending is None:
        return response

    await supabase_auth.resend_verification(payload.email)

    pending.expires_at = pending_expiration()

    await session.commit()

    return response


async def login(
    session: AsyncSession,
    payload: LoginRequest,
) -> AuthResponse:
    authentication = await supabase_auth.sign_in(
        payload.email,
        payload.password,
    )

    response = AuthResponse.model_validate(
        authentication,
        from_attributes=True,
    )

    user = await session.get(User, authentication.user.id)

    if user is None:
        user = await recover_registration(
            session,
            authentication.user,
        )

    check_account_status(user)

    return response


def check_account_status(user: User) -> None:
    if user.status == UserStatus.BANNED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is banned",
        )

    if user.status == UserStatus.SUSPENDED:
        if user.suspended_until is None or user.suspended_until > datetime.now(
            timezone.utc
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Account is suspended",
            )


async def refresh(
    session: AsyncSession,
    payload: RefreshTokenRequest,
) -> AuthResponse:
    authentication = await supabase_auth.refresh_session(payload.refresh_token)

    user = await session.get(User, authentication.user.id)

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Complete account verification before continuing",
        )

    check_account_status(user)

    return AuthResponse.model_validate(
        authentication,
        from_attributes=True,
    )


async def logout(access_token: str) -> None:
    await supabase_auth.sign_out(access_token)
