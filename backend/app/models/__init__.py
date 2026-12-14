"""Export the ORM entities and register their tables on the shared metadata.

Alembic imports this package to load the mappings, including the identity
reference supplied by app.db.external_tables.
"""

from app.models.group import Group
from app.models.group_member import GroupMember
from app.models.matching import (
    MatchingRequest,
    MatchingAvailabilitySlot,
    MatchProposal,
    MatchProposalParticipant,
    Notification,
    PushSubscription,
    NotificationDelivery,
)
from app.models.pending_registration import PendingRegistration
from app.models.profile import Profile
from app.models.user import User

__all__ = [
    "Group",
    "MatchingRequest",
    "MatchingAvailabilitySlot",
    "MatchProposal",
    "MatchProposalParticipant",
    "Notification",
    "PushSubscription",
    "NotificationDelivery",
    "GroupMember",
    "PendingRegistration",
    "Profile",
    "User",
]
