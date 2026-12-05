from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """All configuration comes from environment variables (prefix NAVISYNC_) or backend/.env."""

    model_config = SettingsConfigDict(env_file=".env", env_prefix="NAVISYNC_", extra="ignore")

    environment: Literal["development", "test", "production"] = "development"
    database_url: str
    jwt_secret: SecretStr
    jwt_issuer: str = "navi-sync"
    access_token_minutes: int = Field(default=15, ge=1, le=60)
    refresh_token_days: int = Field(default=30, ge=1, le=90)
    login_max_failures: int = Field(default=5, ge=3, le=20)
    login_lockout_minutes: int = Field(default=15, ge=1, le=1440)
    cors_origins: list[str] = []
    # Uploaded evidence (photos). A local directory for now; keep it out of OneDrive and back it up.
    file_storage_dir: str = "storage/files"
    max_upload_bytes: int = Field(default=10 * 1024 * 1024, ge=100 * 1024, le=50 * 1024 * 1024)
    # Signs checkpoint QR codes. Changing it invalidates every printed checkpoint code.
    checkpoint_key: SecretStr
    # Health checks. Phones on shift report every heartbeat_interval_s; no report for contact_lost_after_s raises
    # an alarm. The monitor runs every monitor_interval_s inside the API process (0 turns it off, e.g. in tests).
    heartbeat_interval_s: int = Field(default=300, ge=60, le=900)
    contact_lost_after_s: int = Field(default=660, ge=120, le=3600)
    low_battery_level: float = Field(default=0.15, ge=0.05, le=0.5)
    monitor_interval_s: int = Field(default=60, ge=0, le=600)

    @field_validator("jwt_secret", "checkpoint_key")
    @classmethod
    def _secret_strength(cls, v: SecretStr, info) -> SecretStr:
        if len(v.get_secret_value()) < 32:
            raise ValueError(f"NAVISYNC_{info.field_name.upper()} must be at least 32 characters")
        return v

    @model_validator(mode="after")
    def _contact_after_heartbeat(self) -> "Settings":
        if self.contact_lost_after_s < self.heartbeat_interval_s + 60:
            raise ValueError("NAVISYNC_CONTACT_LOST_AFTER_S must be at least a minute longer than the heartbeat interval")
        return self

    @field_validator("database_url")
    @classmethod
    def _async_driver(cls, v: str) -> str:
        if not v.startswith("postgresql+asyncpg://"):
            raise ValueError("NAVISYNC_DATABASE_URL must use the postgresql+asyncpg:// driver")
        return v


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
