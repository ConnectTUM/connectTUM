"""Local account roles and restrictions used by the authentication service."""

from enum import StrEnum


# PostgreSQL user_role stores these values. They govern application behavior
# and are separate from PostgreSQL login roles.
class UserRole(StrEnum):
    # Default role, subject to the profile completion dependency.
    STUDENT = "student"
    # Exempt from profile completion checks after authentication.
    ADMIN = "admin"


# PostgreSQL user_status stores these values. The auth service evaluates
# restrictions, including whether a recorded suspension has ended.
class UserStatus(StrEnum):
    # Default state with no local account-status restriction.
    ACTIVE = "active"
    # Blocks access while the suspension has no end or ends in the future.
    # An elapsed deadline permits access with the stored status unchanged.
    SUSPENDED = "suspended"
    # Blocks access regardless of any suspension deadline.
    BANNED = "banned"
