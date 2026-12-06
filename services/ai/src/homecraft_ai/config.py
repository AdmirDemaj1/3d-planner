"""Service configuration, read from the environment (never hard-coded secrets)."""

from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", "../../.env"), extra="ignore")

    env: Literal["development", "test", "staging", "production"] = Field(
        default="development", alias="NODE_ENV"
    )
    app_version: str = Field(default="0.0.0-dev", alias="APP_VERSION")
    # Shared secret for NestJS -> Python calls (rule 3: only the API calls this service).
    ai_service_token: SecretStr = Field(alias="AI_SERVICE_TOKEN", min_length=32)
    sentry_dsn: str | None = Field(default=None, alias="SENTRY_DSN")
    sentry_traces_sample_rate: float = Field(
        default=0.1, alias="SENTRY_TRACES_SAMPLE_RATE", ge=0, le=1
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]  # values come from the environment
