"""Load settings for automatic matching, proposals and optional delivery.

The module-level instance reads MATCHING_-prefixed environment variables
and a UTF-8 .env file relative to the working directory. Environment values
take precedence, and extra entries are ignored. During initialization,
Pydantic validates types and the bounds declared on each field. Durations
are in seconds.
"""

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

TWENTY_FOUR_HOURS = 24 * 60 * 60


# Keep settings descriptions in comments to preserve Pydantic schema metadata.
class MatchingSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        env_prefix="MATCHING_",
        extra="ignore",
    )

    # Start the in-process worker during application lifespan. The matching
    # routes, including request-time reconciliation, are available either way.
    worker_enabled: bool = True
    # Base wait after a successful cycle. A local wake signal can end the wait
    # early, and scan execution time is additional.
    scan_interval_seconds: float = Field(default=30.0, gt=0)
    # Cap the exponential wait after failures that escape the cycle. The
    # worker logs failures handled within a scan item and continues the cycle.
    worker_max_backoff_seconds: float = Field(default=300.0, gt=0)
    # ID limit for each discovery phase and row limit for a delivery claim.
    # Each phase applies the limit independently.
    batch_size: int = Field(default=50, ge=1, le=1000)
    # Bound the same-course candidate query for each anchor request before
    # compatibility ranking.
    candidate_limit: int = Field(default=500, ge=1, le=10_000)
    # Total attempts for proposal creation and orphan repair. Lifecycle units
    # pass this value plus one. The retry helper rolls back after stale discovery
    # or retryable database errors before another attempt.
    lock_retry_attempts: int = Field(default=3, ge=1, le=10)

    # Lifetime in seconds added to the creation time of a new proposal. Expiry
    # checks use the stored deadline, so later setting changes apply only to
    # newly created proposals.
    proposal_ttl_seconds: int = Field(default=TWENTY_FOUR_HOURS, gt=0)

    # Permit staging and processing deliveries on channels with registered
    # senders. Application bootstrap leaves the sender registry empty. In-app
    # notifications are staged independently of this flag.
    external_delivery_enabled: bool = False
    # Include the push subscription router during API assembly. Registering a
    # subscription stores a destination. Sending requires a push sender.
    push_subscriptions_enabled: bool = False
    # Maximum claims per delivery row, including the first claim and claims
    # whose leases expire. Each claim increments the count before sending.
    delivery_max_attempts: int = Field(default=5, ge=1, le=50)
    # Base wait after a retryable result, doubled for each subsequent attempt.
    delivery_base_backoff_seconds: float = Field(default=30.0, gt=0)
    # Cap applied to every computed retry wait.
    delivery_max_backoff_seconds: float = Field(default=3600.0, gt=0)
    # Time from batch claim until an unfinished row is eligible for another
    # claim. The batch shares one deadline and sends run sequentially after
    # the claim commits, so a lease can expire while the batch is in progress.
    delivery_lease_seconds: float = Field(default=120.0, gt=0)
    # Timeout passed to asyncio.wait_for for each sender call. A timeout is a
    # retryable result subject to the delivery attempt budget.
    delivery_timeout_seconds: float = Field(default=10.0, gt=0)


matching_settings = MatchingSettings()
