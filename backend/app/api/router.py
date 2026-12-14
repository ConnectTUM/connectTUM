"""Compose the versioned API from its feature routers.

Authentication, groups, matching, in-app notifications and profiles are
registered under /api/v1. Feature routers define their own resource prefixes
and access dependencies. The unversioned health probe is registered in
app.main.
"""

from fastapi import APIRouter

from app.api.routes.auth import router as auth_router
from app.api.routes.group import router as group_router
from app.api.routes.matching import router as matching_router
from app.api.routes.notification import router as notification_router
from app.api.routes.profile import router as profile_router
from app.api.routes.push_subscription import router as push_subscription_router
from app.core.matching_config import matching_settings

api_router = APIRouter(prefix="/api/v1")

api_router.include_router(auth_router)
api_router.include_router(group_router)
api_router.include_router(matching_router)
# The switch is evaluated when this module assembles the router. Subscription
# endpoints and external notification delivery have independent settings.
if matching_settings.push_subscriptions_enabled:
    api_router.include_router(push_subscription_router)
api_router.include_router(notification_router)
api_router.include_router(profile_router)
