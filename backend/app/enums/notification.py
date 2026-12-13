from enum import StrEnum


class NotificationKind(StrEnum):
    MATCH_PROPOSED = "match_proposed"
    MATCH_COMPLETED = "match_completed"
    MATCH_DECLINED = "match_declined"
    MATCH_EXPIRED = "match_expired"
    MATCH_CANCELLED = "match_cancelled"
    MATCHING_SUSPENDED = "matching_suspended"


class DeliveryChannel(StrEnum):
    PUSH = "push"
    EMAIL = "email"


class DeliveryStatus(StrEnum):
    PENDING = "pending"
    SENDING = "sending"
    DELIVERED = "delivered"
    FAILED = "failed"
