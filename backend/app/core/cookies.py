"""Manage the browser's refresh credential on the versioned auth path.

The cookie is host-only because no Domain is supplied. HttpOnly limits
script access and SameSite=Strict restricts cross-site transmission. Secure
defaults to true and can be disabled by configuration. Routes that change
the cookie also enforce their own Origin check.
"""

from fastapi import Request, Response

from app.core.config import settings


REFRESH_COOKIE_NAME = "connecttum_refresh_token"
REFRESH_COOKIE_PATH = "/api/v1/auth"


def set_refresh_cookie(response: Response, refresh_token: str) -> None:
    """Set or replace the cookie after verification, login or refresh.

    Args:
        response: Outgoing response to receive the Set-Cookie header.
        refresh_token: Provider credential to store. The configured Max-Age
            (30 days by default) controls browser retention. Supabase can
            reject the credential before that interval elapses.
    """
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        max_age=settings.refresh_cookie_max_age_seconds,
        path=REFRESH_COOKIE_PATH,
        secure=settings.refresh_cookie_secure,
        httponly=True,
        samesite="strict",
    )


def get_refresh_cookie(request: Request) -> str | None:
    """Return the parsed cookie value, preserving an empty string.

    A missing cookie returns None so refresh can distinguish absence from
    an empty cookie to clear. The provider checks nonempty values.
    """
    return request.cookies.get(REFRESH_COOKIE_NAME)


def clear_refresh_cookie(response: Response) -> None:
    """Expire the cookie on the outgoing response with the original scope.

    Deletion uses zero Max-Age and preserves the security attributes.
    Sending this header alone has no effect on provider session state.
    """
    response.delete_cookie(
        key=REFRESH_COOKIE_NAME,
        path=REFRESH_COOKIE_PATH,
        secure=settings.refresh_cookie_secure,
        httponly=True,
        samesite="strict",
    )
