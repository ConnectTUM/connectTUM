from fastapi import APIRouter

from app.api.routes.auth import router as auth_router
from app.api.routes.group import router as group_router
from app.api.routes.profile import router as profile_router

api_router = APIRouter(prefix="/api/v1")

api_router.include_router(auth_router)
api_router.include_router(group_router)
api_router.include_router(profile_router)
