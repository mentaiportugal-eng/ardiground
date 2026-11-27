"""Environment-based settings. Secrets have no defaults: a missing secret is a startup error."""

import re
from functools import lru_cache
from typing import Annotated, Literal
from urllib.parse import urlsplit

from cryptography.fernet import Fernet
from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

GITHUB_WEB_BASE = "https://github.com"

# The browser apps that sign people in through this API.
WebApp = Literal["web", "backoffice"]
GITHUB_API_BASE = "https://api.github.com"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: Literal["development", "test", "production"] = "development"
    database_url: str
    secret_key: SecretStr = Field(min_length=32)
    token_encryption_key: SecretStr

    public_base_url: str = "http://localhost:4200"
    allowed_origins: Annotated[list[str], NoDecode] = ["http://localhost:4200"]
    # The backoffice web app's address, when it is deployed. Its writes are trusted and
    # GitHub sign-in can start and finish there. Unset, nobody can sign in to the backoffice.
    backoffice_base_url: str | None = None

    github_client_id: str = ""
    github_client_secret: SecretStr = SecretStr("")
    github_web_base: str = GITHUB_WEB_BASE
    github_api_base: str = GITHUB_API_BASE
    github_timeout_seconds: float = 10.0

    # Runtime AI uses server-side API keys only, never a personal Claude login or subscription.
    ai_provider: Literal["anthropic", "openai", "gemini"] = "anthropic"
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
    gemini_api_key: SecretStr = SecretStr("")
    gemini_base_url: str | None = None

    # GitHub usernames allowed to review community hardware submissions.
    hardware_reviewers: Annotated[list[str], NoDecode] = []
    arduino_cli_path: str | None = None
    # zig, to build sketches for the Playground's Arduino-API simulator locally.
    zig_path: str | None = None
    # The compile service (compiler/ in this repository). When set, builds go there and this
    # server never runs the compiler itself.
    compiler_url: str | None = None
    compiler_token: SecretStr = SecretStr("")
    # Declares that this deployment isolates the compiler. Required in production.
    compile_sandboxed: bool = False
    compile_timeout_seconds: int = Field(default=300, ge=10, le=900)
    # Custom-board fabrication (app/custom_board/kicad/fabricate.py): KiCad's command-line
    # tool, the Freerouting jar and Java. Left unset, they are looked for in their usual
    # places on a development machine. Production also needs `compile_sandboxed`.
    kicad_cli_path: str | None = None
    freerouting_jar: str | None = None
    java_path: str | None = None
    fabrication_timeout_seconds: int = Field(default=600, ge=60, le=1800)

    session_ttl_hours: int = 24 * 14
    # Off: people without an organization can sign in but not use the workspace, so access is
    # by an organization's join link only (services/trials.py).
    individual_access: bool = True
    rate_limit_per_minute: int = 600
    auth_rate_limit_per_minute: int = 30

    @field_validator("allowed_origins", "hardware_reviewers", mode="before")
    @classmethod
    def split_origins(cls, value: object) -> object:
        # Commas are the documented separator; semicolons and spaces are accepted too, since
        # they are easy to type into a hosting dashboard by mistake.
        if isinstance(value, str):
            return [item for item in re.split(r"[,;\s]+", value) if item]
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
            if self.backoffice_base_url and not self.backoffice_base_url.startswith("https://"):
                raise ValueError("BACKOFFICE_BASE_URL must use https in production")
            if self.compiler_url and not self.compiler_url.startswith("https://"):
                raise ValueError("COMPILER_URL must use https in production")
            if (self.github_web_base, self.github_api_base) != (GITHUB_WEB_BASE, GITHUB_API_BASE):
                raise ValueError("GitHub endpoints cannot be overridden in production")
            if self.anthropic_base_url is not None:
                raise ValueError("The Anthropic endpoint cannot be overridden in production")
        return self

    @property
    def trusted_origins(self) -> frozenset[str]:
        """Origins allowed to send writes: ALLOWED_ORIGINS plus the web app's own address.

        Compared as scheme://host[:port] in lower case, so a trailing slash or path in the
        setting doesn't lock the web app out of its own API.
        """
        return frozenset(
            origin
            for origin in map(
                origin_of,
                [self.public_base_url, self.backoffice_base_url or "", *self.allowed_origins],
            )
            if origin
        )

    def base_url_for(self, web_app: WebApp) -> str | None:
        """Where a web app lives, without a trailing slash; None for an undeployed backoffice."""
        url = self.backoffice_base_url if web_app == "backoffice" else self.public_base_url
        return url.strip().rstrip("/") if url else None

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


def origin_of(url: str) -> str | None:
    """The scheme://host[:port] part of a URL, in lower case; None if it isn't http(s)."""
    parts = urlsplit(url.strip())
    if parts.scheme.lower() not in ("http", "https") or not parts.netloc:
        return None
    return f"{parts.scheme}://{parts.netloc}".lower()


@lru_cache
def get_settings() -> Settings:
    return Settings()
