import httpx
from fastapi import HTTPException

from app.core.config import settings


def _service_headers() -> dict[str, str]:
    return {
        "apiKey": settings.supabase_service_role_key,
        "Authorization": f"Bearer {settings.supabase_service_role_key}",
        "Content-Type": "application/json",
    }


def _parse_query(query: str) -> dict[str, str]:
    return {
        part.split("=", 1)[0]: part.split("=", 1)[1]
        for part in query.split("&")
        if "=" in part
    }


async def rest_select(table: str, query: str) -> list[dict]:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.get(
            f"{settings.supabase_url}/rest/v1/{table}",
            params={"select": "*", **_parse_query(query)},
            headers=_service_headers(),
        )

        if response.status_code >= 400:
            raise HTTPException(
                status_code=400,
                detail="Error fetching data from database",
            )

        return response.json()


async def rest_insert(table: str, values: dict) -> list[dict]:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.post(
            f"{settings.supabase_url}/rest/v1/{table}",
            headers={
                **_service_headers(),
                "Prefer": "return=representation",
            },
            json=values,
        )

        if response.status_code >= 400:
            raise HTTPException(
                status_code=400,
                detail="Unable to save account",
            )

        return response.json()


async def rest_update(table: str, matching_query: str, values: dict) -> list[dict]:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.patch(
            f"{settings.supabase_url}/rest/v1/{table}",
            params=_parse_query(matching_query),
            headers={
                **_service_headers(),
                "Prefer": "return=representation",
            },
            json=values,
        )

        if response.status_code >= 400:
            raise HTTPException(
                status_code=400,
                detail="Unable to update account",
            )

        return response.json()


async def rest_delete(table: str, matching_query: str) -> None:
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.delete(
            f"{settings.supabase_url}/rest/v1/{table}",
            params=_parse_query(matching_query),
            headers=_service_headers(),
        )

        if response.is_error:
            raise HTTPException(
                status_code=400,
                detail="Unable to delete data from database",
            )
