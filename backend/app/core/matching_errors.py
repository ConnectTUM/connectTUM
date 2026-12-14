"""Define matching conflicts, concealed lookup failures and field errors.

FastAPI's ordinary HTTP exception handler places the supplied detail under
the response's detail key. Matching conflicts use an object containing code
and message. Missing or inaccessible resources use a string. The APIError
handler for account and onboarding failures has a separate response shape.
Service-level request validation uses the standard HTTP 422 detail list.
"""

from enum import StrEnum

from fastapi import HTTPException, status
from fastapi.exceptions import RequestValidationError


# Report a conflicting recorded decision before checking expiry or closure.
# For an undecided participant, expired proposals have a specific code and
# other terminal states share proposal_closed. The generic matching_conflict
# covers inconsistent participation and exhausted lifecycle attempts.
class MatchingErrorCode(StrEnum):
    # Already searching is a successful replay. A missing request or any
    # state other than searching or suspended prevents resumption.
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
    """Expose the selected conflict code and its message in HTTP 409 detail.

    A conflict can follow committed cancellation or expiry. Clients may need
    to reload state even though the requested action failed.
    """

    def __init__(self, code: MatchingErrorCode) -> None:
        self.code = code
        super().__init__(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": code.value, "message": MATCHING_ERROR_MESSAGES[code]},
        )


class ProposalNotFoundError(HTTPException):
    """Use the same HTTP 404 for absent, inaccessible or incomplete proposal views."""

    def __init__(self) -> None:
        super().__init__(
            status_code=status.HTTP_404_NOT_FOUND, detail="Proposal not found"
        )


class NotificationNotFoundError(HTTPException):
    """Return HTTP 404 when the recipient-scoped notification lookup fails."""

    def __init__(self) -> None:
        super().__init__(
            status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found"
        )


class PushSubscriptionNotFoundError(HTTPException):
    """Return HTTP 404 when a user-scoped subscription deletion finds no row."""

    def __init__(self) -> None:
        super().__init__(
            status_code=status.HTTP_404_NOT_FOUND, detail="Subscription not found"
        )


"""422 in FastAPI's native shape, for checks the Pydantic schema cannot do."""


def body_validation_error(field: str, message: str) -> RequestValidationError:
    """Build a single body-field validation failure for the caller to raise.

    Args:
        field: Submitted field name, such as campuses or max_capacity.
        message: Explanation of the failed service check.

    Returns:
        A RequestValidationError with location ("body", field), type
        value_error and null input. The matching and push routes use the
        standard FastAPI validation response for these errors.
    """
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
