from typing import Annotated

from fastapi import APIRouter, Depends

from app.core.auth import get_current_user
from app.schemas.profile import ProfileUpdate
from app.services.supabase_rest import rest_update

router = APIRouter(prefix="/profiles", tags=["Profiles"])


@router.get("/me")
async def get_profile(
    current_user: Annotated[dict, Depends(get_current_user)],
):
    return current_user


@router.patch("/me")
async def update_profile(
    payload: ProfileUpdate,
    current_user: Annotated[dict, Depends(get_current_user)],
):
    values = payload.model_dump(exclude_unset=True)
    await rest_update("profiles", f"id=eq.{current_user['id']}", values)
    return {**current_user, **values}
