""" separate settings class so the existing app.core.config.Settings does not need to change
"""

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

TWENTY_FOUR_HOURS = 24 * 60 * 60


class MatchingSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        env_prefix="MATCHING_", # only for matching settings, not the rest of the app
        extra="ignore",
    )

    worker_enabled: bool = True
    scan_interval_seconds: float = Field(default=30.0, gt=0)
    worker_max_backoff_seconds: float = Field(default=300.0, gt=0)
    batch_size: int = Field(default=50, ge=1, le=1000)
    candidate_limit: int = Field(default=500, ge=1, le=10_000)
    lock_retry_attempts: int = Field(default=3, ge=1, le=10)

    proposal_ttl_seconds: int = Field(default=TWENTY_FOUR_HOURS, gt=0)

    external_delivery_enabled: bool = False
    push_subscriptions_enabled: bool = False
    delivery_max_attempts: int = Field(default=5, ge=1, le=50)
    delivery_base_backoff_seconds: float = Field(default=30.0, gt=0)
    delivery_max_backoff_seconds: float = Field(default=3600.0, gt=0)
    delivery_lease_seconds: float = Field(default=120.0, gt=0)
    delivery_timeout_seconds: float = Field(default=10.0, gt=0)


matching_settings = MatchingSettings()
