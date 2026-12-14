"""Call Supabase Auth and translate provider replies into application contracts.

Each operation sends one request, classifies the status and, where needed,
validates the successful body. All operations can raise APIError for rate
limits (429), unavailable service (503) or unexpected responses (502).
Recognized client errors also have operation-specific mappings below.
Local account resolution, restrictions and cookie handling belong to callers.
"""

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
    """Return a single unambiguous provider code from headers and JSON.

    Collect nonempty strings from x-sb-error-code headers and the JSON
    error_code and code fields. Repeated identical values agree. Invalid
    JSON still permits a header code. Conflicting values or no usable
    code yield None, so the caller cannot infer a particular client error.
    """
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
    """Forward one trimmed ASCII decimal delay from a rate-limited response.

    Return None for missing or duplicate headers, dates and other formats.
    The value is passed to the caller without scheduling a retry here.
    """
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
    """Accept 2xx status or raise a translated error before body validation.

    Args:
        response: Provider reply. HTTP 429 and statuses of 500 or higher
            take precedence over any reported code.
        error_codes: Provider codes recognized for this operation on the
            remaining 4xx responses, after rate-limit and temporary codes.
        error_code: Public application code shared by those operation errors.

    Raises:
        APIError: HTTP 429 or a rate-limit code yields AUTH_RATE_LIMITED
            with a usable Retry-After if supplied. Server failures and
            temporary codes yield AUTH_SERVICE_UNAVAILABLE. After these
            checks, only recognized codes produce the operation error.
            Other failures, including redirects and ambiguous 4xx replies,
            yield INVALID_AUTH_SERVICE_RESPONSE without provider messages.
    """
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
    """Parse a successful reply using the operation's Pydantic contract.

    Args:
        response: Buffered reply that passed status classification.
        schema: Identity or session model. Sessions require a user UUID,
            nonempty credentials, a token type and a positive lifetime.

    Returns:
        The validated model with extra provider fields ignored.

    Raises:
        APIError: For invalid JSON or a schema violation. These are upstream
            response errors (502), separate from request validation (422).
    """
    try:
        return schema.model_validate_json(response.content)
    except ValidationError as exc:
        raise APIError(ErrorCode.INVALID_AUTH_SERVICE_RESPONSE) from exc


def auth_headers(access_token: str | None = None) -> dict[str, str]:
    """Build JSON headers with the project publishable key as apikey.

    User lookup and logout also supply an access token for Authorization.
    The refresh grant carries its credential in the JSON body.
    """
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
    """Send a single request with a fresh async client and no retry loop.

    The client context closes on return or failure. HTTPX applies the
    15-second setting to connect, read, write and pool timeouts. There is
    no separate end-to-end deadline here.

    Args:
        method: HTTP verb for the provider operation.
        endpoint: Relative path appended to the configured URL and /auth/v1/.
        access_token: Optional user bearer for the request headers.
        **kwargs: HTTPX request options, including JSON and query parameters.

    Returns:
        The buffered response, including non-success statuses for the
        operation to classify.

    Raises:
        APIError: HTTPX request errors, including timeouts and transport
            failures, become AUTH_SERVICE_UNAVAILABLE. A failure to receive
            a response leaves the outcome upstream uncertain.
    """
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
    """Post the normalized address and registration password to signup.

    Returns:
        The provider identity, including the optional identities list used
        to decide whether to store a pending registration.

    Raises:
        APIError: Recognized signup rejections, including duplicate email
            codes, map to REGISTRATION_FAILED.
    """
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
    """Request a signup resend for the pending email via POST resend.

    A 2xx status suffices. The body is ignored and delivery is unconfirmed.

    Raises:
        APIError: Recognized resend errors map to VERIFICATION_RESEND_FAILED.
    """
    response = await auth_request(
        "POST", "resend", json={"email": email, "type": "signup"}
    )
    check_auth_response(
        response,
        error_codes=RESEND_ERROR_CODES,
        error_code=ErrorCode.VERIFICATION_RESEND_FAILED,
    )


async def verify_email(email: str, code: str) -> SupabaseSessionResponse:
    """Submit the email and code as a signup verification to POST verify.

    Returns:
        The session and user for comparison with the locked registration.

    Raises:
        APIError: Recognized verification failures, including otp_expired,
            map to INVALID_VERIFICATION_CODE.
    """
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
    """Exchange the email and unmodified password at POST token.

    Returns:
        The password grant's session and identity for local account lookup.

    Raises:
        APIError: Recognized login failures, including email_not_confirmed
            and user_banned, share INVALID_CREDENTIALS. A local account
            ban is evaluated separately after successful authentication.
    """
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
    """Resolve the supplied bearer through GET user on each lookup.

    Returns:
        The provider identity whose UUID selects the local user. This
        client does not decode token claims or assign application roles.

    Raises:
        APIError: Recognized bearer or session errors map to INVALID_ACCESS_TOKEN.
    """
    response = await auth_request("GET", "user", access_token=access_token)
    check_auth_response(
        response,
        error_codes=ACCESS_TOKEN_ERROR_CODES,
        error_code=ErrorCode.INVALID_ACCESS_TOKEN,
    )
    return validate_response(response, SupabaseUser)


async def refresh_session(refresh_token: str) -> SupabaseSessionResponse:
    """Send the cookie value to POST token using the refresh_token grant.

    Returns:
        The session including the refresh credential to use next. The
        client does not compare the returned value with the input.

    Raises:
        APIError: Recognized failures such as session_expired, token reuse
            and validation_failed map to INVALID_REFRESH_TOKEN. An unknown
            4xx alone does not establish that the cookie is invalid.
    """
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
    """Request revocation via POST logout with the bearer and scope=local.

    Success is based on status alone. No subsequent token check confirms
    when the provider stops accepting previously issued credentials.

    Raises:
        APIError: Recognized access errors map to INVALID_ACCESS_TOKEN.
    """
    response = await auth_request(
        "POST", "logout", access_token=access_token, params={"scope": "local"}
    )
    check_auth_response(
        response,
        error_codes=ACCESS_TOKEN_ERROR_CODES,
        error_code=ErrorCode.INVALID_ACCESS_TOKEN,
    )
