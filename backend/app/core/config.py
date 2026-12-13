"""Load the backend's database, identity provider and browser settings.

The module-level instance reads process environment variables and a UTF-8
.env file relative to the working directory. Environment values take
precedence over file values, and extra entries are ignored. Missing required
fields or invalid values can stop application import. The running application
reuses the initialized settings across requests.
"""

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from urllib.parse import urlsplit


# Keep settings descriptions in comments to preserve Pydantic schema metadata.
class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # These three settings are required strings. Engine construction and Auth
    # requests use them directly.
    # The async PostgreSQL URL can contain database credentials. The connection
    # role governs database privileges for API and worker operations.
    database_url: str
    # The Supabase project URL is the base for /auth/v1 requests. Its identities
    # must correspond to auth.users in the configured database.
    supabase_url: str
    # Sent as the apikey header to Supabase Auth. Use the project's publishable
    # key and keep privileged service credentials out of this setting.
    supabase_publishable_key: str

    # The development default is overridden with the deployed browser origin.
    # CORS and the auth routes' trusted Origin check share this exact value.
    frontend_url: str = "http://localhost:4200"

    # Positive local pending-registration lifetime, advertised by register and
    # resend. Supabase controls the validity period of its verification codes.
    otp_expiration_seconds: int = Field(default=600, gt=0)

    # Apply the browser's Secure transport restriction when setting and
    # clearing the refresh cookie. HttpOnly, SameSite=Strict and the auth path
    # are fixed in app.core.cookies.
    refresh_cookie_secure: bool = True
    # Positive browser cookie Max-Age (30 days by default). Supabase controls
    # whether the refresh token itself is still valid.
    refresh_cookie_max_age_seconds: int = Field(default=30 * 24 * 60 * 60, gt=0)

    @field_validator("frontend_url")
    @classmethod
    def validate_frontend_origin(cls, value: str) -> str:
        """Validate the origin used for exact browser Origin matching.

        Accept HTTP or HTTPS with a lowercase authority and an optional
        non-default port. Reject credentials, whitespace, paths (including a
        trailing slash), queries, fragments and zero or invalid ports.

        Args:
            value: The configured frontend origin.

        Returns:
            The supplied origin verbatim. Its spelling must match the browser's
            Origin header exactly.

        Raises:
            ValueError: If parsing fails or the origin violates these checks.
        """
        try:
            parsed = urlsplit(value)

            if (
                parsed.scheme not in ("http", "https")
                or not parsed.hostname
                or parsed.username is not None
                or parsed.password is not None
                or parsed.path
                or parsed.query
                or parsed.fragment
                or parsed.netloc.endswith(":")
                or any(character.isspace() for character in value)
            ):
                raise ValueError

            port = parsed.port

            if port == 0:
                raise ValueError

            if (parsed.scheme == "http" and port == 80) or (
                parsed.scheme == "https" and port == 443
            ):
                raise ValueError

            # Parsing can discard empty query and fragment delimiters and
            # normalize scheme case. Check the original spelling too.
            if value != f"{parsed.scheme}://{parsed.netloc}":
                raise ValueError

            if parsed.netloc != parsed.netloc.lower():
                raise ValueError

        except ValueError:
            raise ValueError(
                "frontend_url must be an HTTP or HTTPS origin "
                "without credentials, a path, query, or fragment"
            ) from None

        return value


settings = Settings()
