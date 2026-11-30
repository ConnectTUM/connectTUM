from datetime import datetime, timezone
from urllib.parse import quote

from fastapi import APIRouter, HTTPException

from app.schemas.auth import (
    LoginRequest,
    RegisterRequest,
    ResendCodeRequest,
    VerifyEmailRequest,
    AuthResponse,
)

from app.services.supabase_auth import (
    pending_expiration,
    resend_verification,
    sign_in,
    signup,
    verify_email,
)
from app.services.supabase_rest import (
    rest_delete,
    rest_insert,
    rest_select,
    rest_update,
)

router = APIRouter(prefix="/auth", tags=["authentication"])


@router.post("/register", status_code=202)
async def register(payload: RegisterRequest):
    existing = await rest_select(
        "profiles",
        f"username=eq.{quote(payload.username)}",
    )

    if existing:
        return {"detail": "Verification code sent if the account is available"}

    pending = await rest_select(
        "pending_registrations",
        f"username=eq.{quote(payload.username)}",
    )
    if pending:
        return {"detail": "Verification code sent if the account is available"}

    sigup_data = await signup(payload.email, payload.password)
    auth_user = sigup_data["user"]
    await rest_insert(
        "pending_registrations",
        {
            "email": payload.email,
            "username": payload.username,
            "auth_user_id": auth_user["id"],
            "expires_at": pending_expiration(),
        },
    )

    return {
        "detail": "Verification code sent",
        "expires_in_seconds": 600,
    }


@router.post("auth/verify-email")
async def verify_email_endpoint(payload: VerifyEmailRequest):
    pending_rows = await rest_select(
        "pending_registrations",
        f"email=eq.{quote(payload.email)}",
    )

    if not pending_rows:
        return {"detail": "Invalid or expired code"}

    pending = pending_rows[0]
    expires_at = datetime.fromisoformat(pending["expires_at"].replace("Z", "+00:00"))
    if expires_at <= datetime.now(timezone.utc):
        await rest_delete("pending_registrations", f"email=eq.{quote(payload.email)}")
        return {"detail": "Invalid or expired code"}

    verification = await verify_email(payload.email, payload.code)
    await rest_insert(
        "profiles",
        {
            "id": pending["auth_user_id"],
            "email": pending["email"],
            "username": pending["username"],
            "role": "student",
            "status": "active",
        },
    )
    await rest_delete("pending_registrations", f"email=eq.{quote(payload.email)}")
    return {
        "detail": "Email verified",
        "access_token": verification.get("access_token"),
        "refresh_token": verification.get("refresh_token"),
        "expires_in": verification.get("expires_in"),
    }


@router.post("/resend-code", status_code=202)
async def resend_code(payload: ResendCodeRequest):
    email = payload.email.lower()
    pending_rows = await rest_select(
        "pending_registrations",
        f"email=eq.{quote(email)}",
    )

    if pending_rows:
        await resend_verification(email)
        await rest_update(
            "pending_registrations",
            f"email=eq.{quote(email)}",
            {"expires_at": pending_expiration()},
        )
    return {"detail": "Verification code sent if the account is available"}


"""bades on username+password takes email and signs in"""


@router.post("/login", response_model=AuthResponse)
async def login(payload: LoginRequest):
    username = payload.username.strip().lower()
    profiles = await rest_select("profiles", f"username=eq.{quote(username)}")
    if not profiles:
        raise HTTPException(
            status_code=401,
            detail="Invalid username or password",
        )
    profile = profiles[0]

    if profile["status"] in ("suspended", "banned"):
        raise HTTPException(
            status_code=403,
            detail=f"Account is {profile['status']}",
        )
    session = await sign_in(profile["email"], payload.password)
    return AuthResponse(
        access_token=session["access_token"],
        refresh_token=session["refresh_token"],
        expires_in=session["expires_in"],
        token_type=session["token_type"],
    )
