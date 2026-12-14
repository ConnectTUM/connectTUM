"""Translate application, persistence and validation failures into responses.

FastAPI handles ordinary raised HTTP exceptions. APIError has a dedicated
handler, and refresh and logout can use the same response builder directly
to attach cookie deletion headers. Database transaction cleanup remains
with the session owner.
"""

import logging

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlalchemy.exc import OperationalError, SQLAlchemyError

from app.core.errors import APIError, ErrorCode
from app.core.middleware import is_versioned_api_path
from app.core.validation import (
    is_auth_api_path,
    sanitize_auth_validation_errors,
)
from app.schemas.errors import ErrorResponse

logger = logging.getLogger(__name__)


def create_error_response(exc: HTTPException) -> JSONResponse:
    """Serialize a caught HTTP failure, preserving its status and headers.

    Args:
        exc: Application error or another HTTP exception with JSON-compatible
            detail, including structured detail.

    Returns:
        JSON with top-level code and detail for APIError. Other exceptions
        passed here retain their detail under a single detail key.
    """
    if isinstance(exc, APIError):
        content = ErrorResponse(
            code=exc.code,
            detail=exc.detail,
        ).model_dump(mode="json")
    else:
        content = {"detail": exc.detail}

    return JSONResponse(
        status_code=exc.status_code,
        content=content,
        headers=exc.headers,
    )


async def api_error_handler(
    request: Request,
    exc: Exception,
) -> JSONResponse:
    """Render a raised APIError using the same contract as direct responses."""
    assert isinstance(exc, APIError)

    return create_error_response(exc)


async def database_operational_error_handler(
    request: Request,
    exc: Exception,
) -> JSONResponse:
    """Map SQLAlchemy OperationalError to DATABASE_UNAVAILABLE (503).

    Log the request method, path and exception class. The log entry omits
    the exception text, SQL statement and bound parameters.
    """
    logger.error(
        "Database operational error: %s %s (%s)",
        request.method,
        request.url.path,
        type(exc).__name__,
    )

    return create_error_response(APIError(ErrorCode.DATABASE_UNAVAILABLE))


async def database_error_handler(
    request: Request,
    exc: Exception,
) -> JSONResponse:
    """Return DATABASE_ERROR (500) for other unhandled SQLAlchemy failures.

    Record the same request and exception metadata as the operational
    handler. Services can translate specific failures before dispatch.
    """
    logger.error(
        "Database error: %s %s (%s)",
        request.method,
        request.url.path,
        type(exc).__name__,
    )

    return create_error_response(APIError(ErrorCode.DATABASE_ERROR))


async def validation_error_handler(
    request: Request,
    exc: Exception,
) -> JSONResponse:
    """Select the HTTP 422 response format by request path.

    Args:
        request: Request whose ASGI path determines whether to sanitize.
        exc: RequestValidationError from FastAPI or application code.
            Internal Pydantic validation failures do not enter this handler.

    Returns:
        A restricted detail list on auth paths and FastAPI's standard
        validation response elsewhere.
    """
    assert isinstance(exc, RequestValidationError)

    if not is_auth_api_path(request.scope["path"]):
        return await request_validation_exception_handler(request, exc)

    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content={
            "detail": sanitize_auth_validation_errors(exc.errors()),
        },
    )


async def unexpected_error_handler(
    request: Request,
    exc: Exception,
) -> PlainTextResponse:
    """Build a plain-text 500 without including the unexpected exception.

    The outer server error handler can send this response outside the
    application middleware, so versioned API paths need an explicit
    no-store header here. The server can still observe the exception.
    """
    response = PlainTextResponse(
        content="Internal Server Error",
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
    )

    if is_versioned_api_path(request.scope["path"]):
        response.headers["Cache-Control"] = "no-store"

    return response


def register_exception_handlers(app: FastAPI) -> None:
    """Install exception dispatch on the supplied FastAPI application.

    OperationalError has a more specific handler than SQLAlchemyError.
    Registering APIError leaves FastAPI's general HTTP exception handler
    in place. The Exception registration supplies the server error fallback.
    """
    app.add_exception_handler(
        APIError,
        api_error_handler,
    )

    app.add_exception_handler(
        OperationalError,
        database_operational_error_handler,
    )

    app.add_exception_handler(
        SQLAlchemyError,
        database_error_handler,
    )

    app.add_exception_handler(
        RequestValidationError,
        validation_error_handler,
    )

    app.add_exception_handler(
        Exception,
        unexpected_error_handler,
    )
