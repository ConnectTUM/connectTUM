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
    response = create_error_response(exc)

    if clear_cookie:
        clear_refresh_cookie(response)

    return response


@router.post("/register", status_code=status.HTTP_202_ACCEPTED)
async def register(
    payload: RegisterRequest,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> dict:
    return await auth.register(session, payload)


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


@router.post("/resend-code", status_code=status.HTTP_202_ACCEPTED)
async def resend_code(
    payload: ResendCodeRequest,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> dict:
    return await auth.resend_code(session, payload)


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
        return _create_auth_error_response(
            APIError(ErrorCode.MISSING_REFRESH_TOKEN),
            clear_cookie=refresh_token is not None,
        )

    try:
        auth_session = await auth.refresh(session, refresh_token)
    except HTTPException as exc:
        return _create_auth_error_response(
            exc,
            clear_cookie=(
                isinstance(exc, APIError)
                and exc.code in REFRESH_COOKIE_INVALIDATION_CODES
            ),
        )

    return _create_auth_response(response, auth_session)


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
