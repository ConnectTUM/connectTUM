from typing import Annotated

from fastapi import APIRouter, Depends, status, Response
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
    RefreshTokenRequest,
)
from app.services import auth
from app.core.auth import bearer


router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post("/register", status_code=status.HTTP_202_ACCEPTED)
async def register(
    payload: RegisterRequest,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> dict:
    return await auth.register(session, payload)


@router.post("/verify-email", response_model=AuthResponse)
async def verify_email(
    payload: VerifyEmailRequest,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> AuthSession:
    return await auth.verify_email(session, payload)


@router.post("/resend-code", status_code=status.HTTP_202_ACCEPTED)
async def resend_code(
    payload: ResendCodeRequest,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> dict:
    return await auth.resend_code(session, payload)


@router.post("/login", response_model=AuthResponse)
async def login(
    payload: LoginRequest,
    session: Annotated[AsyncSession, Depends(get_db)],
) -> AuthSession:
    return await auth.login(session, payload)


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
