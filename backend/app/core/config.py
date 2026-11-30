from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str

    supabase_url: str
    supabase_anon_key: str
    supabase_service_role_key: str

    frontend_url: str = "http://localhost:4200"


settings = Settings()
