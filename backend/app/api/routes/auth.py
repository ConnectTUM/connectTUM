from typing import Annotated

from fastapi import APIRouter, Depends, status, Response
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi.security import HTTPAuthorizationCredentials
from app.db.session import get_db
from app.schemas.auth import (
    AccessTokenResponse,
    AuthResponse,
    AuthSession,
    LoginRequest,
    RegisterRequest,
    ResendCodeRequest,
    VerifyEmailRequest,
    RefreshTokenRequest,
)
from app.services import auth
from app.core.auth import bearer
from app.core.cookies import set_refresh_cookie
from app.core.csrf import require_trusted_origin


router = APIRouter(prefix="/auth", tags=["Authentication"])


def _create_auth_response(
    response: Response,
    auth_session: AuthSession,
) -> AccessTokenResponse:
    set_refresh_cookie(response, auth_session.refresh_token)

    response.headers["Cache-Control"] = "no-store"

    return AccessTokenResponse(
        access_token=auth_session.access_token,
        expires_in=auth_session.expires_in,
        token_type=auth_session.token_type,
    )


@router.post("/register", status_code=status.HTTP_202_ACCEPTED)
async def register(
    payload: RegisterRequest,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> dict:
    return await auth.register(session, payload)


@router.post(
    "/verify-email",
    response_model=AccessTokenResponse,
    dependencies=[Depends(require_trusted_origin)],
)
async def verify_email(
    payload: VerifyEmailRequest,
    response: Response,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> AccessTokenResponse:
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
    response_model=AccessTokenResponse,
    dependencies=[Depends(require_trusted_origin)],
)
async def login(
    payload: LoginRequest,
    response: Response,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> AccessTokenResponse:
    auth_session = await auth.login(session, payload)

    return _create_auth_response(response, auth_session)


@router.post("/refresh", response_model=AuthResponse)
async def refresh(
    payload: RefreshTokenRequest,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> AuthSession:
    return await auth.refresh(session, payload)


@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
async def logout(
    credentials: Annotated[
        HTTPAuthorizationCredentials,
        Depends(bearer),
    ],
) -> Response:
    await auth.logout(credentials.credentials)

    return Response(status_code=status.HTTP_204_NO_CONTENT)
