from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.core.auth import get_current_user
from app.services.supabase import rest_update

router = APIRouter(prefix = "/profiles", tags = ["profiles"])

class ProfileUpdate(BaseModel):
    display_name : str | None = Field(default=None, max_length=100)
    degree_program : str | None = Field(default=None, max_length=150)
    semester: int | None = Field(default=None, ge=1, le=20)
    academic_goals: str | None = Field(default=None, max_length=2000)


@router.get("/me")
async def get_profile(current_user: dict = Depends(get_current_user)):
    return current_user

@router.patch("/me")
async def update_profile(payload: ProfileUpdate, current_user: dict = Depends(get_current_user)):
    values = payload.model_dump(exclude_unset=True)
    await rest_update("profiles", f"id=eq.{current_user['id']}", values)
    return {**current_user, **values}
