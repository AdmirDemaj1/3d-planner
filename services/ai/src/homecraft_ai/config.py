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
    # The designer's agents use Claude when a key is set; without one they fall back to
    # deterministic rules (the design still fits, is in stock and within budget).
    anthropic_api_key: SecretStr | None = Field(default=None, alias="ANTHROPIC_API_KEY")
    designer_llm_model: str = Field(default="claude-opus-5-5", alias="DESIGNER_LLM_MODEL")
    designer_llm_enabled: bool = Field(default=True, alias="DESIGNER_LLM_ENABLED")

    @property
    def llm_available(self) -> bool:
        return self.designer_llm_enabled and self.anthropic_api_key is not None


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]  # values come from the environment
