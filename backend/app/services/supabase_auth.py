import httpx
from fastapi import HTTPException, status

from app.core.config import settings
from typing import TypeVar

from pydantic import BaseModel, ValidationError

from app.schemas.supabase_auth import (
    SupabaseSessionResponse,
    SupabaseUser,
)

T = TypeVar("T", bound=BaseModel)


def validate_response(
    response: httpx.Response,
    schema: type[T],
) -> T:
    try:
        return schema.model_validate_json(response.content)
    except ValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Invalid authentication service response",
        ) from exc


def auth_headers(access_token: str | None = None) -> dict[str, str]:
    headers = {
        "apikey": settings.supabase_publishable_key,
        "Content-Type": "application/json",
    }

    if access_token is not None:
        headers["Authorization"] = f"Bearer {access_token}"

    return headers


async def auth_request(
    method: str,
    endpoint: str,
    access_token: str | None = None,
    **kwargs,
) -> httpx.Response:
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.request(
                method,
                f"{settings.supabase_url}/auth/v1/{endpoint}",
                headers=auth_headers(access_token),
                **kwargs,
            )
    except httpx.RequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication service unavailable",
        ) from exc

    if response.status_code == 429:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many authentication requests",
        )

    if response.status_code >= 500:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication service unavailable",
        )

    return response


async def signup(
    email: str,
    password: str,
) -> SupabaseUser:
    response = await auth_request(
        "POST",
        "signup",
        json={"email": email, "password": password},
    )

    if response.is_error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unable to create account",
        )

    return validate_response(response, SupabaseUser)


async def resend_verification(email: str) -> None:
    response = await auth_request(
        "POST",
        "resend",
        json={"email": email, "type": "signup"},
    )

    if response.is_error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unable to resend verification code",
        )


async def verify_email(
    email: str,
    code: str,
) -> SupabaseSessionResponse:
    response = await auth_request(
        "POST",
        "verify",
        json={"email": email, "token": code, "type": "signup"},
    )

    if response.is_error:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired verification code",
        )

    return validate_response(response, SupabaseSessionResponse)


async def sign_in(
    email: str,
    password: str,
) -> SupabaseSessionResponse:
    response = await auth_request(
        "POST",
        "token",
        params={"grant_type": "password"},
        json={"email": email, "password": password},
    )

    if response.is_error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )

    return validate_response(response, SupabaseSessionResponse)


async def get_current_auth_user(
    access_token: str,
) -> SupabaseUser:
    response = await auth_request(
        "GET",
        "user",
        access_token=access_token,
    )

    if response.is_error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
        )

    return validate_response(response, SupabaseUser)


async def refresh_session(
    refresh_token: str,
) -> SupabaseSessionResponse:
    response = await auth_request(
        "POST",
        "token",
        params={"grant_type": "refresh_token"},
        json={"refresh_token": refresh_token},
    )

    if response.is_error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired refresh token",
        )

    return validate_response(response, SupabaseSessionResponse)


async def sign_out(access_token: str) -> None:
    response = await auth_request(
        "POST",
        "logout",
        access_token=access_token,
        params={"scope": "local"},
    )

    if response.is_error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
        )
