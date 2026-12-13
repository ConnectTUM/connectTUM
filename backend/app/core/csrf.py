from fastapi import Request

from app.core.config import settings
from app.core.errors import APIError, ErrorCode


async def require_trusted_origin(request: Request) -> None:
    origins = request.headers.getlist("origin")

    if origins != [settings.frontend_url]:
        raise APIError(ErrorCode.UNTRUSTED_ORIGIN)
