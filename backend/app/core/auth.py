from typing import Annotated

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.security.utils import get_authorization_scheme_param
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import APIError, ErrorCode
from app.db.session import get_db
from app.models.user import User
from app.services.auth import check_account_status
from app.services.supabase_auth import get_current_auth_user


class RequiredBearer(HTTPBearer):
    async def __call__(
        self,
        request: Request,
    ) -> HTTPAuthorizationCredentials:
        headers = {"WWW-Authenticate": "Bearer"}
        authorization_values = request.headers.getlist("Authorization")

        if len(authorization_values) > 1:
            raise APIError(
                ErrorCode.INVALID_ACCESS_TOKEN,
                headers=headers,
            )

        authorization = request.headers.get("Authorization")

        if not authorization or not authorization.strip():
            raise APIError(
                ErrorCode.MISSING_ACCESS_TOKEN,
                headers=headers,
            )

        scheme, token = get_authorization_scheme_param(authorization)

        if scheme.lower() != "bearer":
            raise APIError(
                ErrorCode.INVALID_ACCESS_TOKEN,
                headers=headers,
            )

        if not token.strip():
            raise APIError(
                ErrorCode.MISSING_ACCESS_TOKEN,
                headers=headers,
            )

        if any(character.isspace() for character in token):
            raise APIError(
                ErrorCode.INVALID_ACCESS_TOKEN,
                headers=headers,
            )

        credentials = await super().__call__(request)

        if credentials is None:
            raise APIError(
                ErrorCode.INVALID_ACCESS_TOKEN,
                headers=headers,
            )

        return credentials


bearer = RequiredBearer(
    auto_error=False,
    scheme_name="HTTPBearer",
)

optional_bearer = HTTPBearer(auto_error=False)


async def get_current_user(
    credentials: Annotated[
        HTTPAuthorizationCredentials,
        Depends(bearer),
    ],
    session: Annotated[AsyncSession, Depends(get_db)],
) -> User:
    try:
        auth_user = await get_current_auth_user(credentials.credentials)
    except APIError as exc:
        if exc.code == ErrorCode.INVALID_ACCESS_TOKEN:
            raise APIError(
                ErrorCode.INVALID_ACCESS_TOKEN,
                headers={"WWW-Authenticate": "Bearer"},
            ) from exc

        raise

    user = await session.get(User, auth_user.id)

    if user is None:
        raise APIError(ErrorCode.ACCOUNT_VERIFICATION_REQUIRED)

    check_account_status(user)

    return user
