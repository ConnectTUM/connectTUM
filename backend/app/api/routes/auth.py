from typing import Annotated

from fastapi import APIRouter, Depends, status, Request, Response, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi.security import HTTPAuthorizationCredentials
from app.db.session import get_db
from app.schemas.auth import (
    AuthResponse,
    AuthSession,
    LoginRequest,
    RegisterRequest,
    ResendCodeRequest,
    VerifyEmailRequest,
)
from app.services import auth
from app.core.auth import optional_bearer
from app.core.cookies import (
    set_refresh_cookie,
    get_refresh_cookie,
    clear_refresh_cookie,
)
from app.core.csrf import require_trusted_origin


router = APIRouter(prefix="/auth", tags=["Authentication"])


def _create_auth_response(
    response: Response,
    auth_session: AuthSession,
) -> AuthResponse:
    set_refresh_cookie(response, auth_session.refresh_token)

    response.headers["Cache-Control"] = "no-store"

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
    response = JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail},
        headers=exc.headers,
    )

    response.headers["Cache-Control"] = "no-store"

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
            HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Missing refresh token",
            ),
            clear_cookie=refresh_token is not None,
        )

    try:
        auth_session = await auth.refresh(session, refresh_token)
    except HTTPException as exc:
        return _create_auth_error_response(
            exc,
            clear_cookie=exc.status_code
            in (
                status.HTTP_401_UNAUTHORIZED,
                status.HTTP_403_FORBIDDEN,
            ),
        )

    return _create_auth_response(response, auth_session)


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
            if exc.status_code != status.HTTP_401_UNAUTHORIZED:
                return _create_auth_error_response(
                    exc,
                    clear_cookie=True,
                )

    response = Response(
        status_code=status.HTTP_204_NO_CONTENT,
    )

    response.headers["Cache-Control"] = "no-store"

    clear_refresh_cookie(response)

    return response
