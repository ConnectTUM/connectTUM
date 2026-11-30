from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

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
)
from app.services import supabase_auth


def pending_expiration() -> datetime:
    return datetime.now(timezone.utc) + timedelta(minutes=10)


async def register(
    session: AsyncSession,
    payload: RegisterRequest,
) -> dict:
    response = {
        "detail": "Verification code sent if the account is available",
        "expires_in_seconds": 600,
    }

    existing = await session.scalar(select(User).where(User.email == payload.email))

    if existing is not None:
        return response

    pending = await session.get(PendingRegistration, payload.email)

    if pending is not None:
        return response

    signup_data = await supabase_auth.signup(
        payload.email,
        payload.password,
    )

    auth_user = signup_data.get("user")

    if not auth_user or not auth_user.get("id"):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Invalid authentication service response",
        )

    if auth_user.get("identities") == []:
        return response

    pending = PendingRegistration(
        email=payload.email,
        auth_user_id=UUID(auth_user["id"]),
        first_name=payload.first_name,
        last_name=payload.last_name,
        expires_at=pending_expiration(),
    )

    session.add(pending)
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

    auth_user = verification.get("user")

    if not auth_user or auth_user.get("id") != str(pending.auth_user_id):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Invalid authentication service response",
        )

    response = AuthResponse.model_validate(verification)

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

    return response


async def resend_code(
    session: AsyncSession,
    payload: ResendCodeRequest,
) -> dict:
    response = {
        "detail": "Verification code sent if the account is available",
        "expires_in_seconds": 600,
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

    auth_user = authentication.get("user")

    if not auth_user or not auth_user.get("id"):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Invalid authentication service response",
        )

    user = await session.get(User, UUID(auth_user["id"]))

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Complete account verification before continuing",
        )

    check_account_status(user)

    return AuthResponse.model_validate(authentication)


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
