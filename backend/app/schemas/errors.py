from pydantic import BaseModel

from app.core.errors import ErrorCode


class ErrorResponse(BaseModel):
    code: ErrorCode
    detail: str
