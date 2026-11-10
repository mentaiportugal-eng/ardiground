import json
import logging
import time
import uuid
from collections import defaultdict
from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse

from app.core.config import Settings
from app.core.errors import error_body

logger = logging.getLogger("ardiground.access")

UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
# Only the sign-in redirects are strict; /auth/me runs on every page load.
AUTH_PREFIX = "/api/v1/auth/github"
PASSWORD_SIGN_IN_PATH = "/api/v1/auth/password"  # noqa: S105 (a URL path, not a password)
Next = Callable[[Request], Awaitable[Response]]


class FixedWindowLimiter:
    """In-process per-client limiter. Replace with Redis when running multiple API workers."""

    def __init__(self) -> None:
        self._hits: dict[tuple[str, int], int] = defaultdict(int)
        self._window = 0

    def allow(self, key: str, limit: int) -> bool:
        window = int(time.monotonic() // 60)
        if window != self._window:
            self._hits.clear()
            self._window = window
        self._hits[(key, window)] += 1
        return self._hits[(key, window)] <= limit


def configure_logging() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    # httpx logs every outbound URL at INFO; those lines add nothing to our access log.
    for name in ("httpx", "httpx2", "anthropic", "openai"):
        logging.getLogger(name).setLevel(logging.WARNING)


def register_middleware(app: FastAPI, settings: Settings) -> None:
    limiter = FixedWindowLimiter()
    trusted_origins = settings.trusted_origins

    @app.middleware("http")
    async def guard_requests(request: Request, call_next: Next) -> Response:
        path = request.url.path
        request_id = uuid.uuid4().hex
        started = time.perf_counter()

        client = request.client.host if request.client else "unknown"
        is_auth = path.startswith((AUTH_PREFIX, PASSWORD_SIGN_IN_PATH))
        limit = settings.auth_rate_limit_per_minute if is_auth else settings.rate_limit_per_minute
        origin = request.headers.get("origin")

        response: Response
        if path.startswith("/api") and not limiter.allow(f"{client}:{is_auth}", limit):
            response = JSONResponse(
                status_code=429, content=error_body("rate_limited", "Too many requests.")
            )
        elif request.method in UNSAFE_METHODS and origin and origin.lower() not in trusted_origins:
            # Session cookies are SameSite=Lax; this rejects any cross-origin write outright.
            response = JSONResponse(
                status_code=403, content=error_body("forbidden_origin", "Origin not allowed.")
            )
        else:
            response = await call_next(request)

        response.headers["X-Request-ID"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "same-origin"
        logger.info(
            json.dumps(
                {
                    "request_id": request_id,
                    "method": request.method,
                    "path": path,
                    "status": response.status_code,
                    "duration_ms": round((time.perf_counter() - started) * 1000, 1),
                }
            )
        )
        return response
