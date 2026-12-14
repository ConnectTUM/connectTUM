"""Resolve protected requests from a bearer header to a local account.

The refresh cookie plays no part in this dependency. Profile and resource
requirements are applied separately by callers.
"""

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
    """Require a single Authorization header with a nonempty bearer token."""

    async def __call__(
        self,
        request: Request,
    ) -> HTTPAuthorizationCredentials:
        """Check header syntax before making any identity request.

        Args:
            request: Incoming request, including repeated header values.

        Returns:
            FastAPI credentials with the token's surrounding spaces stripped.
            The Bearer scheme is case-insensitive.

        Raises:
            APIError: All rejections return HTTP 401 with a Bearer challenge.
                Repeated headers are invalid. An absent or blank header or
                empty bearer value counts as missing. Other schemes, internal
                token whitespace and failed extraction count as invalid.
        """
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


# Both dependencies use the same OpenAPI scheme name. Only logout accepts
# FastAPI's optional extraction without the stricter checks above.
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
    """Look up the bearer upstream, then enforce local account restrictions.

    Args:
        credentials: Required bearer extracted from Authorization.
        session: Request session shared with downstream dependencies and
            handlers. This lookup neither writes nor commits.

    Returns:
        The local user selected by provider UUID, including the application
        role stored in the database. Neither role bypasses the status check.

    Raises:
        APIError: Invalid access tokens receive a Bearer challenge. Other
            provider failures propagate with their original headers. Missing
            users require verification without login recovery. Bans and
            ongoing suspensions also deny access.
        SQLAlchemyError: If the local lookup fails.
    """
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
