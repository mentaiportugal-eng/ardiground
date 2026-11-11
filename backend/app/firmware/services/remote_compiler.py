"""Sends a build to the compile service (compiler/ in this repository) and reads its answer.

The service runs the compiler on a host with none of this server's secrets. Anything that
goes wrong on the way is reported as "unavailable", never as a failed build, so people aren't
told their code is broken when the service is down.
"""

import logging
from collections.abc import Sequence

import httpx

from app.core.config import Settings
from app.firmware.schemas.firmware import CompileResult
from app.schemas.project_spec import SourceFile

logger = logging.getLogger(__name__)

# Room for the service's cold start (it sleeps when idle) on top of the build, but under the
# 300-second limit every Vercel function has on the Hobby plan.
_MAX_WAIT_SECONDS = 280


def compile_remotely(
    settings: Settings,
    fqbn: str,
    main: SourceFile,
    files: Sequence[SourceFile],
    digest: str,
    transport: httpx.BaseTransport | None = None,
    *,
    libraries: Sequence[tuple[str, str]] = (),
) -> CompileResult:
    def unavailable(message: str) -> CompileResult:
        return CompileResult(status="unavailable", message=message, fqbn=fqbn, source_hash=digest)

    url = f"{(settings.compiler_url or '').rstrip('/')}/compile"
    body = {
        "fqbn": fqbn,
        "main": main.path,
        "files": [{"path": f.path, "content": f.content} for f in files],
        "libraries": [{"name": name, "version": version} for name, version in libraries],
    }
    try:
        with httpx.Client(
            timeout=min(settings.compile_timeout_seconds + 60, _MAX_WAIT_SECONDS),
            transport=transport,
        ) as client:
            response = client.post(
                url,
                json=body,
                headers={"Authorization": f"Bearer {settings.compiler_token.get_secret_value()}"},
            )
    except httpx.TimeoutException:
        logger.warning("compile service timed out")
        return unavailable("The compile service took too long to answer. Please try again.")
    except httpx.HTTPError as exc:
        logger.warning("compile service unreachable: %s", type(exc).__name__)
        return unavailable("The compile service can't be reached right now.")
    if response.status_code == 401:
        logger.error("compile service refused the token; check COMPILER_TOKEN on both sides")
        return unavailable("The compile service refused this server. Check COMPILER_TOKEN.")
    if response.status_code != 200:
        logger.warning("compile service answered %s", response.status_code)
        return unavailable("The compile service can't compile right now.")
    try:
        data = response.json()
        return CompileResult(
            status=data["status"],
            message=str(data["message"]),
            output=str(data.get("output") or ""),
            size=data.get("size"),
            fqbn=fqbn,
            source_hash=digest,
            hex=data.get("hex"),
        )
    except (ValueError, KeyError, TypeError):
        logger.warning("compile service sent an unreadable answer")
        return unavailable("The compile service sent an answer this server can't read.")
