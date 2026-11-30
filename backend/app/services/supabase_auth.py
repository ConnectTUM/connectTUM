from datetime import datetime, timedelta, timezone

import httpx
from fastapi import HTTPException, status

from app.core.config import settings


def auth_headers(access_token: str) -> dict[str, str]:
    return {
        "apiKey": settings.supabase_publishable_key,
        "Authorization": f"Bearer {access_token}",
        "Content-Type": "application/json",
    }


async def signup(email: str, password: str) -> dict:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.post(
            f"{settings.supabase_url}/auth/v1/signup",
            headers={
                "apiKey": settings.supabase_publishable_key,
                "Content-Type": "application/json",
            },
            json={"email": email, "password": password},
        )

    if response.status_code >= 400:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=response.json().get("msg")
            or response.json().get("error_description")
            or "Unable to create account",
        )

    data = response.json()
    user = data.get("user")

    if not user or not user.get("id"):
        raise HTTPException(
            status_code=409,
            detail="An account for this email already exists",
        )

    return data


async def resend_verification(email: str) -> None:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.post(
            f"{settings.supabase_url}/auth/v1/resend",
            headers={
                "apiKey": settings.supabase_publishable_key,
                "Content-Type": "application/json",
            },
            json={"email": email, "type": "signup"},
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
            headers={
                "apiKey": settings.supabase_publishable_key,
                "Content-Type": "application/json",
            },
            json={"email": email, "token": code, "type": "signup"},
        )

    if response.status_code >= 400:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired verification code",
        )

    return response.json()


async def sign_in(email: str, password: str) -> dict:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.post(
            f"{settings.supabase_url}/auth/v1/token",
            params={"grant_type": "password"},
            headers={
                "apiKey": settings.supabase_publishable_key,
                "Content-Type": "application/json",
            },
            json={"email": email, "password": password},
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
            headers=auth_headers(access_token),
        )

        if response.status_code >= 400:
            raise HTTPException(
                status_code=401,
                detail="Invalid or expired access token",
            )

        return response.json()


def pending_expiration() -> str:
    return (datetime.now(timezone.utc) + timedelta(minutes=10)).isoformat()
