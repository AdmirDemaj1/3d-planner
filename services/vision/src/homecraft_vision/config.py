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
    # Claude reads room labels and dimension text. Without credentials that step is skipped and
    # the plan must be calibrated by hand (it always can be).
    anthropic_api_key: SecretStr | None = Field(default=None, alias="ANTHROPIC_API_KEY")
    vision_llm_model: str = Field(default="claude-opus-5-5", alias="VISION_LLM_MODEL")
    vision_llm_enabled: bool = Field(default=True, alias="VISION_LLM_ENABLED")
    # Largest accepted upload (bytes); the API enforces the same limit before calling.
    max_upload_bytes: int = Field(default=20 * 1024 * 1024, alias="PLAN_MAX_UPLOAD_BYTES")

    @property
    def llm_available(self) -> bool:
        return self.vision_llm_enabled and self.anthropic_api_key is not None


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]  # values come from the environment
