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
    assert isinstance(exc, APIError)

    return create_error_response(exc)


async def database_operational_error_handler(
    request: Request,
    exc: Exception,
) -> JSONResponse:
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
    response = PlainTextResponse(
        content="Internal Server Error",
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
    )

    if is_versioned_api_path(request.scope["path"]):
        response.headers["Cache-Control"] = "no-store"

    return response


def register_exception_handlers(app: FastAPI) -> None:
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
