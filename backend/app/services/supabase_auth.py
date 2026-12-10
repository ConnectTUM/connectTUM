from typing import TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from app.core.config import settings
from app.core.errors import APIError, ErrorCode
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
        raise APIError(ErrorCode.INVALID_AUTH_SERVICE_RESPONSE) from exc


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
        raise APIError(ErrorCode.AUTH_SERVICE_UNAVAILABLE) from exc

    if response.status_code == 429:
        raise APIError(ErrorCode.AUTH_RATE_LIMITED)

    if response.status_code >= 500:
        raise APIError(ErrorCode.AUTH_SERVICE_UNAVAILABLE)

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
        raise APIError(ErrorCode.REGISTRATION_FAILED)

    return validate_response(response, SupabaseUser)


async def resend_verification(email: str) -> None:
    response = await auth_request(
        "POST",
        "resend",
        json={"email": email, "type": "signup"},
    )

    if response.is_error:
        raise APIError(ErrorCode.VERIFICATION_RESEND_FAILED)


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
        raise APIError(ErrorCode.INVALID_VERIFICATION_CODE)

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
        raise APIError(ErrorCode.INVALID_CREDENTIALS)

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
        raise APIError(ErrorCode.INVALID_ACCESS_TOKEN)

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
        raise APIError(ErrorCode.INVALID_REFRESH_TOKEN)

    return validate_response(response, SupabaseSessionResponse)


async def sign_out(access_token: str) -> None:
    response = await auth_request(
        "POST",
        "logout",
        access_token=access_token,
        params={"scope": "local"},
    )

    if response.is_error:
        raise APIError(ErrorCode.INVALID_ACCESS_TOKEN)
