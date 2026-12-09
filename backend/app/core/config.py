from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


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


settings = Settings()
