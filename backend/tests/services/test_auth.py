"""Exercise local registration, verification and account lifecycle rules.

Session doubles model pending and existing accounts, and Supabase helpers
return synthetic identities, sessions or errors. Cover repeated registration,
pending expiry and resend, identity checks before finalization, login recovery,
restrictions on login and refresh, and sign-out delegation. Assertions inspect
staged objects, commit calls and returned sessions. They do not demonstrate
database locking or live Supabase behavior.
"""

import asyncio
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.errors import APIError, ErrorCode
from app.enums.user import UserStatus
from app.models.pending_registration import PendingRegistration
from app.models.profile import Profile
from app.models.user import User
from app.schemas.auth import (
    LoginRequest,
    RegisterRequest,
    ResendCodeRequest,
    VerifyEmailRequest,
)
from app.schemas.supabase_auth import (
    SupabaseSessionResponse,
    SupabaseUser,
)
from app.services import auth


@pytest.fixture
def session():
    """Control account and pending lookups and capture transaction calls."""
    return MagicMock(spec=AsyncSession)


@pytest.fixture
def user_id():
    return uuid4()


@pytest.fixture
def user(user_id):
    return User(
        id=user_id,
        email="student@tum.de",
        status=UserStatus.ACTIVE,
    )


@pytest.fixture
def auth_user(user_id):
    """Represent a confirmed upstream identity that matches the local fixtures."""
    return SupabaseUser(
        id=user_id,
        email="student@tum.de",
        identities=[{"provider": "email"}],
        email_confirmed_at=datetime.now(timezone.utc),
    )


@pytest.fixture
def auth_session(auth_user):
    return SupabaseSessionResponse(
        access_token="test-access-token",
        refresh_token="test-refresh-token",
        expires_in=3600,
        token_type="bearer",
        user=auth_user,
    )


@pytest.fixture
def pending(user_id):
    """Provide a pending registration with a future verification deadline."""
    return PendingRegistration(
        email="student@tum.de",
        auth_user_id=user_id,
        first_name="Test",
        last_name="Student",
        expires_at=datetime.now(timezone.utc) + timedelta(minutes=10),
    )


@pytest.fixture
def register_request():
    return RegisterRequest(
        email="student@tum.de",
        first_name="Test",
        last_name="Student",
        password="TestPassword123",
    )


@pytest.fixture
def login_request():
    return LoginRequest(
        email="student@tum.de",
        password="TestPassword123",
    )


@pytest.fixture
def verify_request():
    return VerifyEmailRequest(
        email="student@tum.de",
        code="123456",
    )


@pytest.fixture
def resend_request():
    return ResendCodeRequest(email="student@tum.de")


# Bracket the call with clock samples to check the relative lifetime without
# sleeping.
def test_pending_expiration():
    before = datetime.now(timezone.utc)
    expiration = auth.pending_expiration()
    after = datetime.now(timezone.utc)

    duration = timedelta(seconds=settings.otp_expiration_seconds)

    assert before + duration <= expiration <= after + duration


def test_active_account(user):
    auth.check_account_status(user)


def test_banned_account(user):
    user.status = UserStatus.BANNED

    with pytest.raises(APIError) as exc:
        auth.check_account_status(user)

    assert exc.value.status_code == 403
    assert exc.value.code == ErrorCode.ACCOUNT_BANNED
    assert exc.value.detail == "Account is banned"


def test_indefinitely_suspended_account(user):
    user.status = UserStatus.SUSPENDED
    user.suspended_until = None

    with pytest.raises(APIError) as exc:
        auth.check_account_status(user)

    assert exc.value.status_code == 403
    assert exc.value.code == ErrorCode.ACCOUNT_SUSPENDED
    assert exc.value.detail == "Account is suspended"


def test_temporarily_suspended_account(user):
    user.status = UserStatus.SUSPENDED
    user.suspended_until = datetime.now(timezone.utc) + timedelta(hours=1)

    with pytest.raises(APIError) as exc:
        auth.check_account_status(user)

    assert exc.value.status_code == 403
    assert exc.value.code == ErrorCode.ACCOUNT_SUSPENDED
    assert exc.value.detail == "Account is suspended"


def test_expired_suspension(user):
    user.status = UserStatus.SUSPENDED
    user.suspended_until = datetime.now(timezone.utc) - timedelta(hours=1)

    auth.check_account_status(user)


# Inspect staged account and profile objects and one commit for removing the
# pending row in the same service operation.
def test_finalize_registration(session, pending):
    user = asyncio.run(auth.finalize_registration(session, pending))

    assert user.id == pending.auth_user_id
    assert user.email == pending.email

    session.add_all.assert_called_once()

    objects = session.add_all.call_args.args[0]
    created_user, created_profile = objects

    assert isinstance(created_user, User)
    assert isinstance(created_profile, Profile)
    assert created_profile.id == pending.auth_user_id
    assert created_profile.first_name == pending.first_name
    assert created_profile.last_name == pending.last_name

    session.delete.assert_awaited_once_with(pending)
    session.commit.assert_awaited_once()


def test_successful_registration(session, register_request, auth_user, monkeypatch):
    session.scalar.return_value = None
    session.get.return_value = None

    signup = AsyncMock(return_value=auth_user)
    monkeypatch.setattr(auth.supabase_auth, "signup", signup)

    response = asyncio.run(auth.register(session, register_request))

    signup.assert_awaited_once_with(
        register_request.email,
        register_request.password,
    )

    session.execute.assert_awaited_once()
    session.commit.assert_awaited_once()

    assert response == {
        "detail": "Verification code sent if the account is available",
        "expires_in_seconds": settings.otp_expiration_seconds,
    }


def test_duplicate_registration(session, user, register_request, monkeypatch):
    session.scalar.return_value = user

    signup = AsyncMock()
    monkeypatch.setattr(auth.supabase_auth, "signup", signup)

    response = asyncio.run(auth.register(session, register_request))

    signup.assert_not_awaited()
    session.execute.assert_not_awaited()
    session.commit.assert_not_awaited()

    assert response == {
        "detail": "Verification code sent if the account is available",
        "expires_in_seconds": settings.otp_expiration_seconds,
    }


def test_registration_already_pending(session, pending, register_request, monkeypatch):
    session.scalar.return_value = None
    session.get.return_value = pending

    signup = AsyncMock()
    monkeypatch.setattr(auth.supabase_auth, "signup", signup)

    response = asyncio.run(auth.register(session, register_request))

    signup.assert_not_awaited()
    session.execute.assert_not_awaited()
    session.commit.assert_not_awaited()

    assert response == {
        "detail": "Verification code sent if the account is available",
        "expires_in_seconds": settings.otp_expiration_seconds,
    }


# An empty identity list simulates the provider's obfuscated signup response.
# The public acknowledgement stays generic and local staging is skipped.
def test_obfuscated_signup_response(session, register_request, auth_user, monkeypatch):
    session.scalar.return_value = None
    session.get.return_value = None

    auth_user.identities = []

    signup = AsyncMock(return_value=auth_user)
    monkeypatch.setattr(auth.supabase_auth, "signup", signup)

    response = asyncio.run(auth.register(session, register_request))

    signup.assert_awaited_once_with(
        register_request.email,
        register_request.password,
    )

    session.execute.assert_not_awaited()
    session.commit.assert_not_awaited()

    assert response == {
        "detail": "Verification code sent if the account is available",
        "expires_in_seconds": settings.otp_expiration_seconds,
    }


def test_successful_verification(
    session, pending, verify_request, auth_session, monkeypatch
):
    session.get.return_value = pending

    verify = AsyncMock(return_value=auth_session)
    monkeypatch.setattr(auth.supabase_auth, "verify_email", verify)

    response = asyncio.run(auth.verify_email(session, verify_request))

    verify.assert_awaited_once_with(
        verify_request.email,
        verify_request.code,
    )

    assert response.access_token == auth_session.access_token
    assert response.refresh_token == auth_session.refresh_token

    session.add_all.assert_called_once()
    session.delete.assert_awaited_once_with(pending)
    session.commit.assert_awaited_once()


def test_verification_without_pending_registration(
    session, verify_request, monkeypatch
):
    session.get.return_value = None

    verify = AsyncMock()
    monkeypatch.setattr(auth.supabase_auth, "verify_email", verify)

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.verify_email(session, verify_request))

    assert exc.value.status_code == 400
    assert exc.value.code == ErrorCode.INVALID_VERIFICATION_CODE
    assert exc.value.detail == "Invalid or expired verification code"
    verify.assert_not_awaited()
    session.commit.assert_not_awaited()


def test_expired_verification(session, pending, verify_request, monkeypatch):
    pending.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)

    session.get.return_value = pending

    verify = AsyncMock()
    monkeypatch.setattr(auth.supabase_auth, "verify_email", verify)

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.verify_email(session, verify_request))

    assert exc.value.status_code == 400
    assert exc.value.code == ErrorCode.INVALID_VERIFICATION_CODE
    assert exc.value.detail == "Invalid or expired verification code"
    verify.assert_not_awaited()
    session.commit.assert_not_awaited()


def test_invalid_verification_code(session, pending, verify_request, monkeypatch):
    session.get.return_value = pending

    monkeypatch.setattr(
        auth.supabase_auth,
        "verify_email",
        AsyncMock(side_effect=APIError(ErrorCode.INVALID_VERIFICATION_CODE)),
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.verify_email(session, verify_request))

    assert exc.value.status_code == 400
    assert exc.value.code == ErrorCode.INVALID_VERIFICATION_CODE
    assert exc.value.detail == "Invalid or expired verification code"

    session.add_all.assert_not_called()
    session.delete.assert_not_awaited()
    session.commit.assert_not_awaited()


def test_verification_user_id_mismatch(
    session, pending, verify_request, auth_session, monkeypatch
):
    session.get.return_value = pending
    auth_session.user.id = uuid4()

    monkeypatch.setattr(
        auth.supabase_auth,
        "verify_email",
        AsyncMock(return_value=auth_session),
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.verify_email(session, verify_request))

    assert exc.value.status_code == 502
    assert exc.value.code == ErrorCode.INVALID_AUTH_SERVICE_RESPONSE
    assert exc.value.detail == "Invalid authentication service response"
    session.add_all.assert_not_called()
    session.commit.assert_not_awaited()


# Start with an expired local deadline to show that a successful resend renews
# it when the pending row still exists.
def test_successful_resend(session, pending, resend_request, monkeypatch):
    pending.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)

    previous_expiration = pending.expires_at
    session.get.return_value = pending

    resend = AsyncMock()
    monkeypatch.setattr(
        auth.supabase_auth,
        "resend_verification",
        resend,
    )

    response = asyncio.run(auth.resend_code(session, resend_request))

    resend.assert_awaited_once_with(resend_request.email)

    assert pending.expires_at > previous_expiration

    assert response == {
        "detail": "Verification code sent if the account is available",
        "expires_in_seconds": settings.otp_expiration_seconds,
    }

    session.commit.assert_awaited_once()


def test_resend_without_pending_registration(session, resend_request, monkeypatch):
    session.get.return_value = None

    resend = AsyncMock()
    monkeypatch.setattr(
        auth.supabase_auth,
        "resend_verification",
        resend,
    )

    response = asyncio.run(auth.resend_code(session, resend_request))

    resend.assert_not_awaited()
    session.commit.assert_not_awaited()

    assert response == {
        "detail": "Verification code sent if the account is available",
        "expires_in_seconds": settings.otp_expiration_seconds,
    }


def test_successful_login(session, user, login_request, auth_session, monkeypatch):
    session.get.return_value = user

    sign_in = AsyncMock(return_value=auth_session)
    monkeypatch.setattr(auth.supabase_auth, "sign_in", sign_in)

    response = asyncio.run(auth.login(session, login_request))

    sign_in.assert_awaited_once_with(
        login_request.email,
        login_request.password,
    )

    assert response.access_token == auth_session.access_token
    assert response.refresh_token == auth_session.refresh_token
    assert response.expires_in == 3600


def test_login_invalid_credentials(session, login_request, monkeypatch):
    monkeypatch.setattr(
        auth.supabase_auth,
        "sign_in",
        AsyncMock(side_effect=APIError(ErrorCode.INVALID_CREDENTIALS)),
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.login(session, login_request))

    assert exc.value.status_code == 401
    assert exc.value.code == ErrorCode.INVALID_CREDENTIALS
    assert exc.value.detail == "Invalid email or password"
    session.get.assert_not_awaited()


@pytest.mark.parametrize(
    "account_status",
    [UserStatus.BANNED, UserStatus.SUSPENDED],
)
def test_login_restricted_account(
    session,
    user,
    login_request,
    auth_session,
    monkeypatch,
    account_status,
):
    user.status = account_status
    user.suspended_until = None
    session.get.return_value = user

    monkeypatch.setattr(
        auth.supabase_auth,
        "sign_in",
        AsyncMock(return_value=auth_session),
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.login(session, login_request))

    assert exc.value.status_code == 403
    assert exc.value.code == (
        ErrorCode.ACCOUNT_BANNED
        if account_status == UserStatus.BANNED
        else ErrorCode.ACCOUNT_SUSPENDED
    )
    assert exc.value.detail == (
        "Account is banned"
        if account_status == UserStatus.BANNED
        else "Account is suspended"
    )


def test_recover_registration(session, pending, auth_user):
    session.get.side_effect = [pending, None]

    user = asyncio.run(auth.recover_registration(session, auth_user))

    assert user.id == auth_user.id

    session.add_all.assert_called_once()
    session.delete.assert_awaited_once_with(pending)
    session.commit.assert_awaited_once()


# Return a missing pending row followed by an existing account to simulate what
# login can see after another request finalizes verification. This sequence
# tests reuse without a second write.
def test_recovery_existing_user(session, user, auth_user):
    session.get.side_effect = [None, user]

    recovered_user = asyncio.run(auth.recover_registration(session, auth_user))

    assert recovered_user is user
    session.add_all.assert_not_called()
    session.commit.assert_not_awaited()


def test_recovery_without_pending_registration(session, auth_user):
    session.get.return_value = None

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.recover_registration(session, auth_user))

    assert exc.value.status_code == 403
    assert exc.value.code == ErrorCode.ACCOUNT_VERIFICATION_REQUIRED
    assert exc.value.detail == "Complete account verification before continuing"
    session.commit.assert_not_awaited()


def test_recovery_unconfirmed_email(session, auth_user):
    auth_user.email_confirmed_at = None

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.recover_registration(session, auth_user))

    assert exc.value.status_code == 403
    assert exc.value.code == ErrorCode.ACCOUNT_VERIFICATION_REQUIRED
    assert exc.value.detail == "Complete account verification before continuing"
    session.commit.assert_not_awaited()


def test_recovery_user_id_mismatch(session, pending, auth_user):
    pending.auth_user_id = uuid4()
    session.get.side_effect = [pending, None]

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.recover_registration(session, auth_user))

    assert exc.value.status_code == 403
    assert exc.value.code == ErrorCode.ACCOUNT_VERIFICATION_REQUIRED
    assert exc.value.detail == "Complete account verification before continuing"
    session.commit.assert_not_awaited()


# Stub recovery itself here to verify delegation after a successful sign-in and
# missing local account. Separate tests exercise its checks.
def test_login_recovers_registration(
    session, user, login_request, auth_session, monkeypatch
):
    session.get.return_value = None

    sign_in = AsyncMock(return_value=auth_session)
    recover = AsyncMock(return_value=user)

    monkeypatch.setattr(auth.supabase_auth, "sign_in", sign_in)
    monkeypatch.setattr(auth, "recover_registration", recover)

    response = asyncio.run(auth.login(session, login_request))

    recover.assert_awaited_once_with(session, auth_session.user)

    assert response.access_token == auth_session.access_token
    assert response.refresh_token == auth_session.refresh_token
    assert response.expires_in == auth_session.expires_in


def test_login_recovery_failure(session, login_request, auth_session, monkeypatch):
    session.get.return_value = None

    monkeypatch.setattr(
        auth.supabase_auth,
        "sign_in",
        AsyncMock(return_value=auth_session),
    )

    recover = AsyncMock(side_effect=APIError(ErrorCode.ACCOUNT_VERIFICATION_REQUIRED))

    monkeypatch.setattr(auth, "recover_registration", recover)

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.login(session, login_request))

    assert exc.value.status_code == 403
    assert exc.value.code == ErrorCode.ACCOUNT_VERIFICATION_REQUIRED
    assert exc.value.detail == "Complete account verification before continuing"

    recover.assert_awaited_once_with(session, auth_session.user)


def test_login_recovery_restricted_account(
    session, user, login_request, auth_session, monkeypatch
):
    session.get.return_value = None
    user.status = UserStatus.BANNED

    monkeypatch.setattr(
        auth.supabase_auth,
        "sign_in",
        AsyncMock(return_value=auth_session),
    )

    recover = AsyncMock(return_value=user)

    monkeypatch.setattr(auth, "recover_registration", recover)

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.login(session, login_request))

    assert exc.value.status_code == 403
    assert exc.value.code == ErrorCode.ACCOUNT_BANNED
    assert exc.value.detail == "Account is banned"

    recover.assert_awaited_once_with(session, auth_session.user)


@pytest.fixture
def refresh_authentication():
    return SupabaseSessionResponse(
        access_token="new-access-token",
        refresh_token="new-refresh-token",
        expires_in=3600,
        token_type="bearer",
        user=SupabaseUser(
            id=uuid4(),
            email="student@tum.de",
        ),
    )


def test_refresh_success(monkeypatch, refresh_authentication):
    session = MagicMock(spec=AsyncSession)

    user = User(
        id=refresh_authentication.user.id,
        email="student@tum.de",
        status=UserStatus.ACTIVE,
    )

    session.get = AsyncMock(return_value=user)

    refresh_session = AsyncMock(return_value=refresh_authentication)

    monkeypatch.setattr(auth.supabase_auth, "refresh_session", refresh_session)

    result = asyncio.run(auth.refresh(session, "old-refresh-token"))

    assert result.access_token == "new-access-token"
    assert result.refresh_token == "new-refresh-token"
    assert result.expires_in == 3600
    assert result.token_type == "bearer"

    refresh_session.assert_awaited_once_with("old-refresh-token")
    session.get.assert_awaited_once_with(User, refresh_authentication.user.id)


# A successful provider refresh is insufficient without a local user. The
# service returns verification-required for this missing account.
def test_refresh_user_not_found(monkeypatch, refresh_authentication):
    session = MagicMock(spec=AsyncSession)
    session.get = AsyncMock(return_value=None)

    monkeypatch.setattr(
        auth.supabase_auth,
        "refresh_session",
        AsyncMock(return_value=refresh_authentication),
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.refresh(session, "test-token"))

    assert exc.value.status_code == 403
    assert exc.value.code == ErrorCode.ACCOUNT_VERIFICATION_REQUIRED
    assert exc.value.detail == "Complete account verification before continuing"


@pytest.mark.parametrize(
    "account_status, suspension_days, expected_detail",
    [
        (UserStatus.BANNED, None, "Account is banned"),
        (UserStatus.SUSPENDED, None, "Account is suspended"),
        (UserStatus.SUSPENDED, 1, "Account is suspended"),
    ],
)
def test_refresh_restricted_account(
    monkeypatch,
    refresh_authentication,
    account_status,
    suspension_days,
    expected_detail,
):
    session = MagicMock(spec=AsyncSession)

    suspended_until = (
        datetime.now(timezone.utc) + timedelta(days=suspension_days)
        if suspension_days is not None
        else None
    )

    user = User(
        id=refresh_authentication.user.id,
        email="student@tum.de",
        status=account_status,
        suspended_until=suspended_until,
    )

    session.get = AsyncMock(return_value=user)

    monkeypatch.setattr(
        auth.supabase_auth,
        "refresh_session",
        AsyncMock(return_value=refresh_authentication),
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.refresh(session, "test-token"))

    assert exc.value.status_code == 403
    assert exc.value.code == (
        ErrorCode.ACCOUNT_BANNED
        if account_status == UserStatus.BANNED
        else ErrorCode.ACCOUNT_SUSPENDED
    )
    assert exc.value.detail == expected_detail


def test_refresh_expired_suspension(monkeypatch, refresh_authentication):
    session = MagicMock(spec=AsyncSession)

    user = User(
        id=refresh_authentication.user.id,
        email="student@tum.de",
        status=UserStatus.SUSPENDED,
        suspended_until=datetime.now(timezone.utc) - timedelta(days=1),
    )

    session.get = AsyncMock(return_value=user)

    monkeypatch.setattr(
        auth.supabase_auth,
        "refresh_session",
        AsyncMock(return_value=refresh_authentication),
    )

    result = asyncio.run(auth.refresh(session, "test-token"))

    assert result.access_token == "new-access-token"
    assert result.refresh_token == "new-refresh-token"


def test_refresh_invalid_token(monkeypatch):
    session = MagicMock(spec=AsyncSession)
    session.get = AsyncMock()

    monkeypatch.setattr(
        auth.supabase_auth,
        "refresh_session",
        AsyncMock(side_effect=APIError(ErrorCode.INVALID_REFRESH_TOKEN)),
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.refresh(session, "invalid-token"))

    assert exc.value.status_code == 401
    assert exc.value.code == ErrorCode.INVALID_REFRESH_TOKEN
    assert exc.value.detail == "Invalid or expired refresh token"
    session.get.assert_not_awaited()


def test_logout_success(monkeypatch):
    sign_out = AsyncMock(return_value=None)

    monkeypatch.setattr(auth.supabase_auth, "sign_out", sign_out)

    result = asyncio.run(auth.logout("test-access-token"))

    assert result is None
    sign_out.assert_awaited_once_with("test-access-token")


def test_logout_invalid_token(monkeypatch):
    monkeypatch.setattr(
        auth.supabase_auth,
        "sign_out",
        AsyncMock(side_effect=APIError(ErrorCode.INVALID_ACCESS_TOKEN)),
    )

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.logout("invalid-token"))

    assert exc.value.status_code == 401
    assert exc.value.code == ErrorCode.INVALID_ACCESS_TOKEN
    assert exc.value.detail == "Invalid or expired access token"


# Freeze the service clock at the suspension deadline. Equality allows access
# while leaving the stored status and deadline untouched.
def test_suspension_expiring_at_current_time(user, monkeypatch):
    now = datetime(2026, 12, 10, 12, 0, 0, tzinfo=timezone.utc)

    user.status = UserStatus.SUSPENDED
    user.suspended_until = now

    clock = MagicMock(wraps=datetime)
    clock.now.return_value = now
    monkeypatch.setattr(auth, "datetime", clock)

    auth.check_account_status(user)

    clock.now.assert_called_once_with(timezone.utc)

    assert user.status == UserStatus.SUSPENDED
    assert user.suspended_until == now


# Freeze the service clock at the code deadline. Equality rejects the request
# before the upstream call or local finalization.
def test_verification_expiring_at_current_time(
    session, pending, verify_request, monkeypatch
):
    now = datetime(2026, 12, 10, 12, 0, 0, tzinfo=timezone.utc)

    pending.expires_at = now
    session.get.return_value = pending

    clock = MagicMock(wraps=datetime)
    clock.now.return_value = now
    monkeypatch.setattr(auth, "datetime", clock)

    verify = AsyncMock()
    monkeypatch.setattr(auth.supabase_auth, "verify_email", verify)

    with pytest.raises(APIError) as exc:
        asyncio.run(auth.verify_email(session, verify_request))

    assert exc.value.status_code == 400
    assert exc.value.code == ErrorCode.INVALID_VERIFICATION_CODE
    assert exc.value.detail == "Invalid or expired verification code"

    clock.now.assert_called_once_with(timezone.utc)

    session.get.assert_awaited_once_with(
        PendingRegistration,
        verify_request.email,
        with_for_update=True,
    )

    verify.assert_not_awaited()
    session.add_all.assert_not_called()
    session.delete.assert_not_awaited()
    session.commit.assert_not_awaited()
