from datetime import datetime, timedelta, timezone
from urllib.parse import quote

import httpx
from fastapi import HTTPException, status

from app.core.config import settings
"Supabase handles everything regarding user-passwords, we never have acces to passwords"
def _service_headers() -> dict[str, str]:
    return {
        "apiKey": settings.supabase_service_role_key,
        "Authorization": f"Bearer {settings.supabase_service_role_key}",
        "Content-Type": "application/json",
    }


def auth_headers(access_token:str) -> dict[str,str]:
    return {
        "apiKey": settings.supabase_anon_key,
        "Authorization": f"Bearer {access_token}",
        "Content-Type": "application/json",
    }


async def signup(email: str, password: str) ->dict:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.post(
            f"{settings.supabase_url}/auth/v1/signup",
            headers = {
                "apiKey": settings.supabase_anon_key,
                "Content-Type": "application/json",
            },
            json = {"email": email, "password": password},
        )

    if response.status_code >= 400:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=response.json().get("msg") or response.json().get("error_description") or "Unable to create account",
        )

    data = response.json()
    user = data.get("user")
    if not user or not user.get("id"):
        raise HTTPException(
            status_code=409,
            detail="An account for this email already exists",
        )
    return data


async def resend_verification(email: str)->None:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.post(
            f"{settings.supabase_url}/auth/v1/resend",
            headers = {
                "apiKey": settings.supabase_anon_key,
                "Content-Type": "application/json",
            },
            json = {"email": email, "type": "signup"},
        )

    if response.status_code >= 400:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unable to resend verification code",
        )


async def verify_email(email: str, code: str) -> dict:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.post(
            f"{settings.supabase_url}/auth/v1/verify",
            headers = {
                "apiKey": settings.supabase_anon_key,
                "Content-Type": "application/json",
            },
            json = {"email": email, "token": code, "type": "signup"},
        )

    if response.status_code >= 400:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired verification code",
        )
    return response.json()


async def sign_in(email:str, password:str) ->dict:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.post(
            f"{settings.supabase_url}/auth/v1/token", 
            params = {"grant_type": "password"},
            headers = {
                "apiKey": settings.supabase_anon_key,
                "Content-Type": "application/json",
            },
            json = {"email": email, "password": password},
        )
        if response.status_code >= 400:
            raise HTTPException(
                status_code=401,
                detail="Invalid username or password",
            )

        return response.json()



async def get_current_auth_user(access_token: str) -> dict:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.get(
            f"{settings.supabase_url}/auth/v1/user",
            headers = auth_headers(access_token),
        )
        if response.status_code >= 400:
            raise HTTPException(
                status_code=401,
                detail="Invalid or expired access token",
            )
        return response.json()


async def rest_select(table:str, query:str,)-> list[dict]:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.get(
            f"{settings.supabase_url}/rest/v1/{table}",
            params = {"select": "*", **_parse_query(query)}, # ** merges dict into another dict
            headers = _service_headers(),
        )
        if response.status_code >= 400:
            raise HTTPException(
                status_code=400,
                detail=f"Error fetching data from database",
            )
        return response.json()


#splits stuff like name=Denisa&lang="en" into a dict like {"name": "Denisa", "lang": "en"}

def _parse_query(query:str) -> dict[str,str]:
    return {
        part.split("=", 1)[0]: part.split("=", 1)[1]
        for part in query.split("&") 
        if "=" in part
    }


""" saves acc to db"""
async def rest_insert(table:str, values:dict) -> list[dict]:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.post(
            f"{settings.supabase_url}/rest/v1/{table}",
            headers = {**_service_headers(),
                    "Prefer": "return=representation",
            },
            json = values,
        )
        if response.status_code >= 400:
            raise HTTPException(
                status_code=400,
                detail=f"Unable to save account",
            )
        return response.json()



"""updates acc in db"""
async def rest_update(table:str, matching_query: str, values:dict)-> list[dict]:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.patch(
            f"{settings.supabase_url}/rest/v1/{table}",
            params = _parse_query(matching_query),
            headers = {**_service_headers(),
                    "Prefer": "return=representation",
            },
            json = values,
        )
        if response.status_code >= 400:
            raise HTTPException(
                status_code=400,
                detail=f"Unable to update account",
            )
        return response.json()


async def rest_delete(table:str, matching_query: str)-> None:
    async with httpx.AsyncClient(timeout = 15) as client:
        response = await client.delete(
            f"{settings.supabase_url}/rest/v1/{table}",
            params = _parse_query(matching_query),
            headers = _service_headers(),
        )


def pending_expiration()->str:
    return (datetime.now(timezone.utc) + timedelta(minutes = 10)).isoformat()
