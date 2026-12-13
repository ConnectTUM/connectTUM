"""
Matching conflicts use ``{"detail": {"code": "...", "message": "..."}}``.
They are plain ``HTTPException`` subclasses, so the existing exception handler
(``create_error_response`` -> ``{"detail": exc.detail}``) renders them unchanged.
Not-found errors follow the existing group convention (plain string detail) and
deliberately do not distinguish "unknown" from "not yours" to avoid leaking
existence.
"""

from enum import StrEnum

from fastapi import HTTPException, status
from fastapi.exceptions import RequestValidationError


class MatchingErrorCode(StrEnum):
    MATCHING_NOT_RESUMABLE = "matching_not_resumable"
    PROPOSAL_EXPIRED = "proposal_expired"
    PROPOSAL_CLOSED = "proposal_closed"
    DECISION_CONFLICT = "decision_conflict"
    MATCHING_CONFLICT = "matching_conflict"


MATCHING_ERROR_MESSAGES: dict[MatchingErrorCode, str] = {
    MatchingErrorCode.MATCHING_NOT_RESUMABLE: "Matching can only be resumed while suspended",
    MatchingErrorCode.PROPOSAL_EXPIRED: "The proposal has expired",
    MatchingErrorCode.PROPOSAL_CLOSED: "The proposal is no longer open",
    MatchingErrorCode.DECISION_CONFLICT: "A different decision was already recorded",
    MatchingErrorCode.MATCHING_CONFLICT: "Matching state changed concurrently; refresh and retry",
}


class MatchingConflictError(HTTPException):
    def __init__(self, code: MatchingErrorCode) -> None:
        self.code = code
        super().__init__(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": code.value, "message": MATCHING_ERROR_MESSAGES[code]},
        )


class ProposalNotFoundError(HTTPException):
    def __init__(self) -> None:
        super().__init__(
            status_code=status.HTTP_404_NOT_FOUND, detail="Proposal not found"
        )


class NotificationNotFoundError(HTTPException):
    def __init__(self) -> None:
        super().__init__(
            status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found"
        )


class PushSubscriptionNotFoundError(HTTPException):
    def __init__(self) -> None:
        super().__init__(
            status_code=status.HTTP_404_NOT_FOUND, detail="Subscription not found"
        )


"""422 in FastAPI's native shape, for checks the Pydantic schema cannot do."""


def body_validation_error(field: str, message: str) -> RequestValidationError:
    return RequestValidationError(
        [
            {
                "type": "value_error",
                "loc": ("body", field),
                "msg": message,
                "input": None,
            }
        ]
    )
