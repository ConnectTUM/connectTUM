"""Coordinate Supabase credentials with local registration and account state.

Public request models parse, trim and lowercase email addresses and restrict
them to the exact domains tum.de and mytum.de. Pending rows use that email
as their key. The provider UUID links an identity to a local account, which
holds the application role independently of provider claims.

The request supplies one session. Write paths commit explicitly and get_db
rolls back the current transaction on escaping exceptions. Early returns can
leave a read transaction open until session cleanup. Local rollback cannot
undo provider operations, even when awaited under a database lock.
"""

from datetime import datetime, timedelta, timezone
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.schemas.supabase_auth import SupabaseUser
from app.enums.user import UserStatus
from app.models.pending_registration import PendingRegistration
from app.models.profile import Profile
from app.models.user import User
from app.schemas.auth import (
    AuthSession,
    LoginRequest,
    RegisterRequest,
    ResendCodeRequest,
    VerifyEmailRequest,
)
from app.services import supabase_auth
from sqlalchemy.dialects.postgresql import insert
from app.core.config import settings
from app.core.errors import APIError, ErrorCode


def pending_expiration() -> datetime:
    """Return the UTC deadline using the configured window (default 600 seconds).

    The application measures from the time of this call. Supabase determines
    code validity independently.
    """
    return datetime.now(timezone.utc) + timedelta(
        seconds=settings.otp_expiration_seconds,
    )


async def finalize_registration(
    session: AsyncSession,
    pending: PendingRegistration,
) -> User:
    """Commit the account, initial profile and pending deletion together.

    Args:
        session: Caller session holding the pending row lock. The commit
            includes all changes in this transaction.
        pending: Registration whose provider UUID the caller has checked.
            It supplies the account email and both profile names.

    Returns:
        The new user with the database defaults for role and status
        (student and active). Both local records share the provider UUID.

    Raises:
        SQLAlchemyError: If persistence fails, including a conflicting
            account or missing external identity. Rollback is left to get_db.
    """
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
    """Resolve a missing account after successful password authentication.

    Login can finish a registration if upstream confirmation survived a
    failed local commit. The provider must supply an email and confirmation
    timestamp. Recovery locks any pending row for the lowercased provider
    email and rechecks the account by UUID. It skips the local code deadline
    check and does not reapply the public email validator to provider data.

    Args:
        session: Login session in which the initial user lookup missed.
        auth_user: Identity from the password grant.

    Returns:
        A user found on recheck, or the user committed by finalization.
        Login still applies account restrictions to either result.

    Raises:
        APIError: Verification is required if confirmation data is missing
            or neither an account nor a matching pending UUID can be found.
        SQLAlchemyError: If a lookup or finalization fails.
    """
    if auth_user.email is None or auth_user.email_confirmed_at is None:
        raise APIError(ErrorCode.ACCOUNT_VERIFICATION_REQUIRED)

    pending = await session.get(
        PendingRegistration,
        auth_user.email.lower(),
        with_for_update=True,
    )

    # A concurrent verifier may have committed the user and deleted the
    # pending row while this request waited. Recheck even if the row is gone.
    user = await session.get(User, auth_user.id)

    if user is not None:
        return user

    if pending is None or pending.auth_user_id != auth_user.id:
        raise APIError(ErrorCode.ACCOUNT_VERIFICATION_REQUIRED)

    return await finalize_registration(session, pending)


async def register(
    session: AsyncSession,
    payload: RegisterRequest,
) -> dict:
    """Request signup and retain the data needed for local verification.

    Skip signup for an existing user or any pending row, even an expired
    one. The lookup transaction stays open across signup without locking
    those rows. Concurrent requests can both reach Supabase before either
    inserts. A failed insert can leave an upstream identity without the
    pending data needed for login recovery.

    Args:
        session: Request session committed after the insert statement,
            including when an email conflict suppresses the write.
        payload: Normalized email, trimmed names and validated password.
            Only the email and password go to Supabase. The pending row
            stores neither the password nor a verification code.

    Returns:
        The same acknowledgement and configured window on insert and
        no-op paths. This does not confirm delivery or reset an existing
        deadline.

    Raises:
        APIError: If signup fails, including explicit provider errors for
            an existing account.
        SQLAlchemyError: If the local reads, insert or commit fail.
    """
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

    # Only an explicit empty list skips this step. Missing or null identities
    # still allow the returned UUID to be paired with the request email.
    if auth_user.identities == []:
        return response

    # Preserve the first row for this email. A conflict on the separate
    # unique auth_user_id constraint alone can still fail the transaction.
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
) -> AuthSession:
    """Verify a signup code while holding the pending row lock.

    Check the deadline once before contacting Supabase. The lock spans the
    HTTP call and local finalization, so resend and recovery for this row
    can wait on provider latency. The returned UUID must match the pending
    identity. The pending row supplies the email used for the new account.
    This path checks neither provider email equality nor a confirmation
    timestamp. It relies on successful code verification and the UUID match.

    Args:
        session: Session that locks by email and commits via finalization.
        payload: Normalized email and six-digit code, including leading zeros.

    Returns:
        Credentials prepared before finalization and released to the route
        only after the local commit succeeds.

    Raises:
        APIError: A missing row or a deadline at or before now yields
            INVALID_VERIFICATION_CODE. Provider failures propagate and a
            UUID mismatch yields INVALID_AUTH_SERVICE_RESPONSE.
        SQLAlchemyError: If locking or local finalization fails.
    """
    pending = await session.get(
        PendingRegistration,
        payload.email,
        with_for_update=True,
    )

    if pending is None or pending.expires_at <= datetime.now(timezone.utc):
        raise APIError(ErrorCode.INVALID_VERIFICATION_CODE)

    verification = await supabase_auth.verify_email(
        payload.email,
        payload.code,
    )

    if verification.user.id != pending.auth_user_id:
        raise APIError(ErrorCode.INVALID_AUTH_SERVICE_RESPONSE)

    response = AuthSession.model_validate(
        verification,
        from_attributes=True,
    )

    await finalize_registration(session, pending)

    return response


async def resend_code(
    session: AsyncSession,
    payload: ResendCodeRequest,
) -> dict:
    """Request another signup code and renew the local verification window.

    Args:
        session: Session holding the row lock across resend and commit.
        payload: Normalized email identifying the pending registration.

    Returns:
        The registration acknowledgement, including when no row exists
        and no provider call is made. Even an expired row can receive a
        fresh deadline measured from the successful provider response.

    Raises:
        APIError: If resend fails before the deadline is changed.
        SQLAlchemyError: If locking or commit fails. An upstream resend
            can succeed without the new deadline being persisted.
    """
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
) -> AuthSession:
    """Authenticate upstream before resolving and checking the local user.

    Args:
        session: Request session. Only recovery can commit during login.
        payload: Normalized email and the password supplied for sign-in.

    Returns:
        The provider session after local access checks. An existing account
        is selected by UUID alone. Only a miss triggers recovery.

    Raises:
        APIError: If sign-in, recovery or the status check rejects access.
            Local rejection withholds credentials without signing out the
            session already issued upstream.
        SQLAlchemyError: If local resolution or recovery fails.
    """
    authentication = await supabase_auth.sign_in(
        payload.email,
        payload.password,
    )

    response = AuthSession.model_validate(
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
    """Apply local restrictions to every role, including administrators.

    Args:
        user: Stored account. For a suspended user, reaching the deadline
            restores access without changing the stored status or deadline.

    Raises:
        APIError: For a ban regardless of deadline, or a suspension with
            no end or an end still in the future.
    """
    if user.status == UserStatus.BANNED:
        raise APIError(ErrorCode.ACCOUNT_BANNED)

    if user.status == UserStatus.SUSPENDED:
        if user.suspended_until is None or user.suspended_until > datetime.now(
            timezone.utc
        ):
            raise APIError(ErrorCode.ACCOUNT_SUSPENDED)


async def refresh(
    session: AsyncSession,
    refresh_token: str,
) -> AuthSession:
    """Exchange the cookie credential before checking local access.

    Args:
        session: Request session used only to read the account by UUID.
        refresh_token: Cookie value forwarded to the provider.

    Returns:
        The credentials to publish in the response and replacement cookie.

    Raises:
        APIError: If the exchange fails or the user is missing or restricted.
            Refresh never attempts registration recovery.
        SQLAlchemyError: If the lookup fails. Any upstream rotation has
            already occurred, so retaining the old cookie cannot ensure
            that a subsequent attempt will work.
    """
    authentication = await supabase_auth.refresh_session(refresh_token)

    user = await session.get(User, authentication.user.id)

    if user is None:
        raise APIError(ErrorCode.ACCOUNT_VERIFICATION_REQUIRED)

    check_account_status(user)

    return AuthSession.model_validate(
        authentication,
        from_attributes=True,
    )


async def logout(access_token: str) -> None:
    """Request local-scope sign-out for the supplied bearer credential.

    The route owns cookie deletion. No database or refresh token is used.

    Raises:
        APIError: If the provider call fails, including an invalid token
            which the logout route treats as success.
    """
    await supabase_auth.sign_out(access_token)
