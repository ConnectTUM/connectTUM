import logging

from fastapi import FastAPI, Request, status, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError, SQLAlchemyError

from app.core.errors import APIError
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

    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"detail": "Database temporarily unavailable"},
    )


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

    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={"detail": "An internal database error occurred"},
    )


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
