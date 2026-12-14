"""Matching notification event codes and external delivery states.

Services use these values as strings. The database columns have no enum
type or vocabulary check for kinds, channels or delivery states.
"""

from enum import StrEnum


# The matching engine and transitions stage these recipient-scoped events
# with the proposal changes.
class NotificationKind(StrEnum):
    # Sent to both participants when a new proposal is available, with expiry.
    MATCH_PROPOSED = "match_proposed"
    # Sent to both participants after mutual acceptance, with the new group ID.
    MATCH_COMPLETED = "match_completed"
    # Sent to the partner when the other participant declines.
    MATCH_DECLINED = "match_declined"
    # Sent to remaining participants when the pending proposal expires.
    MATCH_EXPIRED = "match_expired"
    # Sent when a proposal is cancelled. Excludes the participant who
    # initiated the stop or preference edit when there is one.
    MATCH_CANCELLED = "match_cancelled"
    # Sent to a non-accepting participant whose search is suspended at expiry.
    MATCHING_SUSPENDED = "matching_suspended"


# Channel codes select registered delivery senders. Application bootstrap
# supplies neither sender, and in-app notification storage is independent.
class DeliveryChannel(StrEnum):
    # Browser push, with one destination per eligible subscription.
    PUSH = "push"
    # Email, with the notification recipient as the destination.
    EMAIL = "email"


# Pending and sending rows can be claimed when due. Delivered and failed are
# terminal states for the worker and remain subject to deletion cascades.
class DeliveryStatus(StrEnum):
    # New or rescheduled work waiting for its next eligible attempt.
    PENDING = "pending"
    # Claimed attempt with a lease. An unfinished row can be claimed again
    # when the lease expires if the attempt budget allows it.
    SENDING = "sending"
    # The sender reported success and the result was recorded.
    DELIVERED = "delivered"
    # Processing ended after a terminal outcome, unavailable destination or
    # exhausted attempt budget.
    FAILED = "failed"
