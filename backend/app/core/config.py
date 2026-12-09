from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from urllib.parse import urlsplit


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str
    supabase_url: str
    supabase_publishable_key: str
    frontend_url: str = "http://localhost:4200"

    otp_expiration_seconds: int = Field(default=600, gt=0)

    refresh_cookie_secure: bool = True
    refresh_cookie_max_age_seconds: int = Field(default=30 * 24 * 60 * 60, gt=0)

    @field_validator("frontend_url")
    @classmethod
    def validate_frontend_origin(cls, value: str) -> str:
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
