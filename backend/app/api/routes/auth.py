from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.schemas.auth import (
    AuthResponse,
    LoginRequest,
    RegisterRequest,
    ResendCodeRequest,
    VerifyEmailRequest,
)
from app.services import auth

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
) -> AuthResponse:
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
) -> AuthResponse:
    return await auth.login(session, payload)
