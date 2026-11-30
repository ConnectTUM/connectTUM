from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.services.supabase import get_current_auth_user, rest_select

bearer = HTTPBearer()

async def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(bearer),) ->dict:
    auth_user = await get_current_auth_user(credentials.credentials)
    user_id = auth_user["id"]
    profiles = await rest_select("profiles", f"id=eq.{user_id}",)
    if not profiles:
        raise HTTPException(
            status_code = 403,
            detail = "Complete account verification before continuing",
        )

    profile = profiles[0]
    if profile["status"] in ("suspended", "banned"):
        raise HTTPException(
            status_code = 403,
            detail = f"Account is {profile['status']}",
        )
    return profile
    