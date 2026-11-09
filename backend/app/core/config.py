"""Environment-based settings. Secrets have no defaults: a missing secret is a startup error."""

from functools import lru_cache
from typing import Annotated, Literal

from cryptography.fernet import Fernet
from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

GITHUB_WEB_BASE = "https://github.com"
GITHUB_API_BASE = "https://api.github.com"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: Literal["development", "test", "production"] = "development"
    database_url: str
    secret_key: SecretStr = Field(min_length=32)
    token_encryption_key: SecretStr

    public_base_url: str = "http://localhost:4200"
    allowed_origins: Annotated[list[str], NoDecode] = ["http://localhost:4200"]

    github_client_id: str = ""
    github_client_secret: SecretStr = SecretStr("")
    github_web_base: str = GITHUB_WEB_BASE
    github_api_base: str = GITHUB_API_BASE
    github_timeout_seconds: float = 10.0

    # Runtime AI uses server-side API keys only, never a personal Claude login or subscription.
    ai_provider: Literal["anthropic", "openai"] = "anthropic"
    ai_model: str | None = None
    ai_effort: Literal["low", "medium", "high", "xhigh", "max"] = "medium"
    ai_refusal_fallbacks: bool = True
    ai_max_output_tokens: int = Field(default=16000, ge=1000, le=64000)
    ai_timeout_seconds: float = Field(default=120.0, gt=0)
    ai_max_retries: int = Field(default=2, ge=0, le=5)
    ai_max_validation_attempts: int = Field(default=3, ge=1, le=5)
    ai_daily_tokens_per_user: int = Field(default=400_000, ge=0)
    ai_daily_tokens_global: int = Field(default=4_000_000, ge=0)
    anthropic_api_key: SecretStr = SecretStr("")
    anthropic_base_url: str | None = None
    openai_api_key: SecretStr = SecretStr("")

    # GitHub usernames allowed to review community hardware submissions.
    hardware_reviewers: Annotated[list[str], NoDecode] = []
    arduino_cli_path: str | None = None
    # Declares that this deployment isolates the compiler. Required in production.
    compile_sandboxed: bool = False
    compile_timeout_seconds: int = Field(default=300, ge=10, le=900)

    session_ttl_hours: int = 24 * 14
    rate_limit_per_minute: int = 600
    auth_rate_limit_per_minute: int = 30

    @field_validator("allowed_origins", "hardware_reviewers", mode="before")
    @classmethod
    def split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    @field_validator("token_encryption_key")
    @classmethod
    def valid_fernet_key(cls, value: SecretStr) -> SecretStr:
        Fernet(value.get_secret_value().encode())
        return value

    @model_validator(mode="after")
    def production_guards(self) -> "Settings":
        if self.environment == "production":
            if not self.public_base_url.startswith("https://"):
                raise ValueError("PUBLIC_BASE_URL must use https in production")
            if (self.github_web_base, self.github_api_base) != (GITHUB_WEB_BASE, GITHUB_API_BASE):
                raise ValueError("GitHub endpoints cannot be overridden in production")
            if self.anthropic_base_url is not None:
                raise ValueError("The Anthropic endpoint cannot be overridden in production")
        return self

    @property
    def cookie_secure(self) -> bool:
        return self.public_base_url.startswith("https://")

    @property
    def github_configured(self) -> bool:
        return bool(self.github_client_id and self.github_client_secret.get_secret_value())

    @property
    def sqlalchemy_url(self) -> str:
        """Normalise plain postgres URLs to the psycopg 3 driver."""
        for prefix in ("postgresql://", "postgres://"):
            if self.database_url.startswith(prefix):
                return "postgresql+psycopg://" + self.database_url[len(prefix) :]
        return self.database_url


@lru_cache
def get_settings() -> Settings:
    return Settings()
