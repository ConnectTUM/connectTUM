from fastapi import HTTPException, Request, status

from app.core.config import settings


async def require_trusted_origin(request: Request) -> None:
    origins = request.headers.getlist("origin")

    if origins != [settings.frontend_url]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Untrusted request origin",
        )
