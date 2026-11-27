from app.ai.providers.anthropic_provider import AnthropicProvider
from app.ai.providers.base import LLMProvider
from app.ai.providers.gemini_provider import GeminiProvider
from app.ai.providers.openai_provider import OpenAIProvider
from app.core.config import Settings

# Google's latest model (ai.google.dev/gemini-api/docs/latest-model). AI_MODEL overrides it.
DEFAULT_GEMINI_MODEL = "gemini-4-argon"


def create_provider(settings: Settings) -> LLMProvider:
    """Build the configured provider, or raise AINotConfigured."""
    if settings.ai_provider == "gemini":
        return GeminiProvider(
            api_key=settings.gemini_api_key.get_secret_value(),
            model=settings.ai_model or DEFAULT_GEMINI_MODEL,
            effort=settings.ai_effort,
            timeout_seconds=settings.ai_timeout_seconds,
            max_retries=settings.ai_max_retries,
            base_url=settings.gemini_base_url,
        )
    if settings.ai_provider == "openai":
        return OpenAIProvider(
            api_key=settings.openai_api_key.get_secret_value(),
            model=settings.ai_model or "",
            timeout_seconds=settings.ai_timeout_seconds,
            max_retries=settings.ai_max_retries,
        )
    return AnthropicProvider(
        api_key=settings.anthropic_api_key.get_secret_value(),
        model=settings.ai_model or "claude-opus-5-5",
        effort=settings.ai_effort,
        use_refusal_fallbacks=settings.ai_refusal_fallbacks,
        timeout_seconds=settings.ai_timeout_seconds,
        max_retries=settings.ai_max_retries,
        base_url=settings.anthropic_base_url,
    )
