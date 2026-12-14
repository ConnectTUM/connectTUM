"""Expose registration, browser sessions and account lookup under /api/v1/auth.

Verification, login, refresh and logout require a trusted Origin before
the handler can change cookies. Registration and resend require neither
Origin nor bearer credentials. Account lookup requires a bearer alone.
The API middleware applies no-store to these responses.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, status, Request, Response, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi.security import HTTPAuthorizationCredentials
from app.db.session import get_db
from app.enums.user import UserStatus
from app.models.user import User
from app.schemas.auth import (
    AuthResponse,
    AuthSession,
    CurrentUserResponse,
    LoginRequest,
    RegisterRequest,
    ResendCodeRequest,
    VerifyEmailRequest,
)
from app.services import auth
from app.core.auth import get_current_user, optional_bearer
from app.core.cookies import (
    set_refresh_cookie,
    get_refresh_cookie,
    clear_refresh_cookie,
)
from app.core.csrf import require_trusted_origin
from app.core.errors import APIError, ErrorCode
from app.core.exceptions import create_error_response


router = APIRouter(prefix="/auth", tags=["Authentication"])

# Only these service errors trigger deletion on refresh. A rate limit,
# provider outage or unrecognized reply leaves the browser cookie in place.
REFRESH_COOKIE_INVALIDATION_CODES = frozenset(
    {
        ErrorCode.INVALID_REFRESH_TOKEN,
        ErrorCode.ACCOUNT_BANNED,
        ErrorCode.ACCOUNT_SUSPENDED,
        ErrorCode.ACCOUNT_VERIFICATION_REQUIRED,
    }
)


def _create_auth_response(
    response: Response,
    auth_session: AuthSession,
) -> AuthResponse:
    """Split an internal session between the browser cookie and public JSON.

    Args:
        response: FastAPI response on which to set or replace the cookie.
        auth_session: Service result containing both provider credentials.

    Returns:
        The access token, lifetime and token type for bearer requests.
    """
    set_refresh_cookie(response, auth_session.refresh_token)

    return AuthResponse(
        access_token=auth_session.access_token,
        expires_in=auth_session.expires_in,
        token_type=auth_session.token_type,
    )


def _create_auth_error_response(
    exc: HTTPException,
    *,
    clear_cookie: bool = False,
) -> JSONResponse:
    """Build the final error response so cookie deletion travels with it.

    Args:
        exc: HTTP failure supplying the status, detail and any headers.
        clear_cookie: Whether to expire the refresh cookie on this response.

    Returns:
        A response ready to send directly, bypassing the success model.
    """
    response = create_error_response(exc)

    if clear_cookie:
        clear_refresh_cookie(response)

    return response


# The 202 acknowledgement also covers an existing user or pending signup.
# Its advertised window gives no information about an existing row's age.
@router.post("/register", status_code=status.HTTP_202_ACCEPTED)
async def register(
    payload: RegisterRequest,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> dict:
    return await auth.register(session, payload)


# Publish credentials only after the service commits the user and profile.
@router.post(
    "/verify-email",
    response_model=AuthResponse,
    dependencies=[Depends(require_trusted_origin)],
)
async def verify_email(
    payload: VerifyEmailRequest,
    response: Response,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> AuthResponse:
    auth_session = await auth.verify_email(session, payload)

    return _create_auth_response(response, auth_session)


# An email without a pending row gets the same 202 as a successful resend.
@router.post("/resend-code", status_code=status.HTTP_202_ACCEPTED)
async def resend_code(
    payload: ResendCodeRequest,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> dict:
    return await auth.resend_code(session, payload)


# Password authentication, any registration recovery and local restrictions
# all precede cookie replacement. Failed login leaves an existing cookie alone.
@router.post(
    "/login",
    response_model=AuthResponse,
    dependencies=[Depends(require_trusted_origin)],
)
async def login(
    payload: LoginRequest,
    response: Response,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> AuthResponse:
    auth_session = await auth.login(session, payload)

    return _create_auth_response(response, auth_session)


# Only the cookie supplies the refresh credential. Success replaces it with
# the value returned upstream. There is no request body or bearer fallback.
@router.post(
    "/refresh",
    response_model=AuthResponse,
    dependencies=[Depends(require_trusted_origin)],
)
async def refresh(
    request: Request,
    response: Response,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> AuthResponse | JSONResponse:
    refresh_token = get_refresh_cookie(request)

    if not refresh_token:
        # Missing and empty cookies both yield 401. Clear only an empty one.
        return _create_auth_error_response(
            APIError(ErrorCode.MISSING_REFRESH_TOKEN),
            clear_cookie=refresh_token is not None,
        )

    try:
        auth_session = await auth.refresh(session, refresh_token)
    except HTTPException as exc:
        # Returning a response handles the exception here. get_db closes
        # the session normally. Database exceptions escape to its rollback
        # path and the shared handlers without a cookie deletion header.
        return _create_auth_error_response(
            exc,
            clear_cookie=(
                isinstance(exc, APIError)
                and exc.code in REFRESH_COOKIE_INVALIDATION_CODES
            ),
        )

    return _create_auth_response(response, auth_session)


# Report effective access after the bearer and account checks. Even an
# elapsed suspension appears active here. The stored row remains unchanged.
@router.get("/me", response_model=CurrentUserResponse)
async def get_me(
    current_user: Annotated[User, Depends(get_current_user)],
) -> CurrentUserResponse:
    return CurrentUserResponse(
        id=current_user.id,
        email=current_user.email,
        role=current_user.role,
        status=UserStatus.ACTIVE,
        suspended_until=None,
    )


# Logout requests revocation only when the optional dependency extracts a
# bearer. It never reads the refresh cookie. Success, no bearer and
# INVALID_ACCESS_TOKEN all produce 204 with cookie deletion. Other caught
# HTTP failures retain their status and headers alongside deletion. An
# Origin rejection prevents the handler from running and leaves the cookie intact.
@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    dependencies=[Depends(require_trusted_origin)],
    openapi_extra={"security": [{}]},
)
async def logout(
    credentials: Annotated[
        HTTPAuthorizationCredentials | None,
        Depends(optional_bearer),
    ],
) -> Response:
    if credentials is not None:
        try:
            await auth.logout(credentials.credentials)
        except HTTPException as exc:
            if not (
                isinstance(exc, APIError) and exc.code == ErrorCode.INVALID_ACCESS_TOKEN
            ):
                return _create_auth_error_response(
                    exc,
                    clear_cookie=True,
                )

    response = Response(
        status_code=status.HTTP_204_NO_CONTENT,
    )

    clear_refresh_cookie(response)

    return response
