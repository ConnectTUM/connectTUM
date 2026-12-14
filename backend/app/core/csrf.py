"""Check the browser Origin on auth operations that can change cookies.

Refresh reads a cookie sent automatically by the browser. Verification and
login can set one, and logout can clear one. These routes check Origin
independently of the application's CORS middleware and SameSite setting.
"""

from fastapi import Request

from app.core.config import settings
from app.core.errors import APIError, ErrorCode


async def require_trusted_origin(request: Request) -> None:
    """Require one exact match for the configured frontend origin.

    Args:
        request: Request whose Origin values are compared verbatim. This
            check does not establish a user's identity.

    Raises:
        APIError: UNTRUSTED_ORIGIN (403) for a missing, mismatched or
            repeated header, even if all repeated values match.
    """
    origins = request.headers.getlist("origin")

    if origins != [settings.frontend_url]:
        raise APIError(ErrorCode.UNTRUSTED_ORIGIN)
