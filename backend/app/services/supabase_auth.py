from typing import TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from app.core.config import settings
from app.core.errors import APIError, ErrorCode
from app.schemas.supabase_auth import SupabaseSessionResponse, SupabaseUser

T = TypeVar("T", bound=BaseModel)

RATE_LIMIT_ERROR_CODES = frozenset(
    {"over_request_rate_limit", "over_email_send_rate_limit"}
)
TEMPORARY_ERROR_CODES = frozenset({"request_timeout", "conflict"})
REGISTRATION_ERROR_CODES = frozenset(
    {
        "weak_password",
        "email_address_invalid",
        "validation_failed",
        "email_exists",
        "user_already_exists",
    }
)
LOGIN_ERROR_CODES = frozenset(
    {"invalid_credentials", "email_not_confirmed", "user_not_found", "user_banned"}
)
VERIFICATION_ERROR_CODES = frozenset(
    {"otp_expired", "validation_failed", "user_not_found"}
)
RESEND_ERROR_CODES = frozenset(
    {"validation_failed", "email_address_invalid", "user_not_found"}
)
REFRESH_TOKEN_ERROR_CODES = frozenset(
    {
        "refresh_token_not_found",
        "refresh_token_already_used",
        "session_expired",
        "session_not_found",
        "user_not_found",
        "validation_failed",
    }
)
ACCESS_TOKEN_ERROR_CODES = frozenset(
    {"bad_jwt", "session_expired", "session_not_found", "user_not_found"}
)


def get_upstream_error_code(response: httpx.Response) -> str | None:
    codes: set[str] = set()

    for header_code in response.headers.get_list("x-sb-error-code"):
        if header_code:
            codes.add(header_code)

    try:
        payload = response.json()
    except ValueError:
        payload = None

    if isinstance(payload, dict):
        for field in ("error_code", "code"):
            code = payload.get(field)

            if isinstance(code, str) and code:
                codes.add(code)

    if len(codes) != 1:
        return None

    return next(iter(codes))


def get_retry_after_headers(
    response: httpx.Response,
) -> dict[str, str] | None:
    values = response.headers.get_list("Retry-After")

    if len(values) != 1:
        return None

    retry_after = values[0].strip()

    if not retry_after.isascii() or not retry_after.isdecimal():
        return None

    return {"Retry-After": retry_after}


def check_auth_response(
    response: httpx.Response,
    *,
    error_codes: frozenset[str],
    error_code: ErrorCode,
) -> None:
    if response.is_success:
        return

    if response.status_code == 429:
        raise APIError(
            ErrorCode.AUTH_RATE_LIMITED,
            headers=get_retry_after_headers(response),
        )

    if response.status_code >= 500:
        raise APIError(ErrorCode.AUTH_SERVICE_UNAVAILABLE)

    if not response.is_client_error:
        raise APIError(ErrorCode.INVALID_AUTH_SERVICE_RESPONSE)

    upstream_code = get_upstream_error_code(response)

    if upstream_code in RATE_LIMIT_ERROR_CODES:
        raise APIError(
            ErrorCode.AUTH_RATE_LIMITED,
            headers=get_retry_after_headers(response),
        )

    if upstream_code in TEMPORARY_ERROR_CODES:
        raise APIError(ErrorCode.AUTH_SERVICE_UNAVAILABLE)

    if upstream_code in error_codes:
        raise APIError(error_code)

    raise APIError(ErrorCode.INVALID_AUTH_SERVICE_RESPONSE)


def validate_response(response: httpx.Response, schema: type[T]) -> T:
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
            return await client.request(
                method,
                f"{settings.supabase_url}/auth/v1/{endpoint}",
                headers=auth_headers(access_token),
                **kwargs,
            )
    except httpx.RequestError as exc:
        raise APIError(ErrorCode.AUTH_SERVICE_UNAVAILABLE) from exc


async def signup(email: str, password: str) -> SupabaseUser:
    response = await auth_request(
        "POST", "signup", json={"email": email, "password": password}
    )
    check_auth_response(
        response,
        error_codes=REGISTRATION_ERROR_CODES,
        error_code=ErrorCode.REGISTRATION_FAILED,
    )
    return validate_response(response, SupabaseUser)


async def resend_verification(email: str) -> None:
    response = await auth_request(
        "POST", "resend", json={"email": email, "type": "signup"}
    )
    check_auth_response(
        response,
        error_codes=RESEND_ERROR_CODES,
        error_code=ErrorCode.VERIFICATION_RESEND_FAILED,
    )


async def verify_email(email: str, code: str) -> SupabaseSessionResponse:
    response = await auth_request(
        "POST", "verify", json={"email": email, "token": code, "type": "signup"}
    )
    check_auth_response(
        response,
        error_codes=VERIFICATION_ERROR_CODES,
        error_code=ErrorCode.INVALID_VERIFICATION_CODE,
    )
    return validate_response(response, SupabaseSessionResponse)


async def sign_in(email: str, password: str) -> SupabaseSessionResponse:
    response = await auth_request(
        "POST",
        "token",
        params={"grant_type": "password"},
        json={"email": email, "password": password},
    )
    check_auth_response(
        response,
        error_codes=LOGIN_ERROR_CODES,
        error_code=ErrorCode.INVALID_CREDENTIALS,
    )
    return validate_response(response, SupabaseSessionResponse)


async def get_current_auth_user(access_token: str) -> SupabaseUser:
    response = await auth_request("GET", "user", access_token=access_token)
    check_auth_response(
        response,
        error_codes=ACCESS_TOKEN_ERROR_CODES,
        error_code=ErrorCode.INVALID_ACCESS_TOKEN,
    )
    return validate_response(response, SupabaseUser)


async def refresh_session(refresh_token: str) -> SupabaseSessionResponse:
    response = await auth_request(
        "POST",
        "token",
        params={"grant_type": "refresh_token"},
        json={"refresh_token": refresh_token},
    )
    check_auth_response(
        response,
        error_codes=REFRESH_TOKEN_ERROR_CODES,
        error_code=ErrorCode.INVALID_REFRESH_TOKEN,
    )
    return validate_response(response, SupabaseSessionResponse)


async def sign_out(access_token: str) -> None:
    response = await auth_request(
        "POST", "logout", access_token=access_token, params={"scope": "local"}
    )
    check_auth_response(
        response,
        error_codes=ACCESS_TOKEN_ERROR_CODES,
        error_code=ErrorCode.INVALID_ACCESS_TOKEN,
    )
