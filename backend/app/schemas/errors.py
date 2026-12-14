"""Response body for application errors handled by app.core.exceptions."""

from pydantic import BaseModel

from app.core.errors import ErrorCode


# APIError responses use a stable machine-readable code and a display detail.
# The handler sets HTTP status and headers separately. Request validation
# errors and ordinary HTTP exceptions use their own response shapes.
class ErrorResponse(BaseModel):
    code: ErrorCode
    detail: str
