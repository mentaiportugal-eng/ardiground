import logging

from fastapi import APIRouter, FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy import text

from app.api.deps import CountedLookup, DbSession, WorkspaceAccess
from app.api.v1 import (
    admin,
    ai,
    auth,
    custom_board,
    hardware,
    libraries,
    organizations,
    projects,
    workspace,
)
from app.core.config import get_settings
from app.core.errors import AppError, error_body, register_error_handlers
from app.core.middleware import configure_logging, register_middleware


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging()
    is_production = settings.environment == "production"
    app = FastAPI(
        title="Ardiground API",
        version="0.1.0",
        docs_url=None if is_production else "/api/docs",
        redoc_url=None,
        openapi_url=None if is_production else "/api/openapi.json",
    )
    register_error_handlers(app)
    register_middleware(app, settings)

    api = APIRouter(prefix="/api/v1")
    api.include_router(auth.router)
    api.include_router(projects.router, dependencies=[WorkspaceAccess])
    api.include_router(hardware.router, dependencies=[CountedLookup])
    api.include_router(ai.router, dependencies=[WorkspaceAccess])
    api.include_router(workspace.router, dependencies=[WorkspaceAccess])
    api.include_router(libraries.router, dependencies=[CountedLookup])
    api.include_router(admin.router)
    api.include_router(organizations.router)
    api.include_router(custom_board.router, dependencies=[CountedLookup])
    app.include_router(api)

    @app.get("/health", tags=["health"])
    def health(db: DbSession) -> dict[str, str]:
        try:
            db.execute(text("SELECT 1"))
        except Exception as exc:
            raise AppError(503, "database_unavailable", "Database is unavailable.") from exc
        return {"status": "ok"}

    return app


def describe_settings_errors(exc: ValidationError) -> list[str]:
    """Names of the settings that are missing or invalid, with the rule each breaks.

    Built from the error type and message only: never from the submitted value, so a secret
    can't leak into a response or a log.
    """
    problems = []
    for error in exc.errors(include_input=False, include_url=False):
        name = "_".join(str(part) for part in error["loc"]).upper()
        reason = "not set" if error["type"] == "missing" else error["msg"]
        problems.append(f"{name}: {reason}" if name else reason)
    return problems


def misconfigured_app(problems: list[str]) -> FastAPI:
    """Stands in when settings are invalid, so the deployment says why instead of crashing."""
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    message = "The server's settings are incomplete: " + "; ".join(problems)

    @app.api_route("/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    def unavailable(_: Request, path: str) -> JSONResponse:
        return JSONResponse(status_code=503, content=error_body("misconfigured", message))

    return app


def build_app() -> FastAPI:
    try:
        return create_app()
    except ValidationError as exc:
        problems = describe_settings_errors(exc)
        logging.getLogger("ardiground").error("settings are invalid: %s", "; ".join(problems))
        return misconfigured_app(problems)


# One unindented, top-level assignment: Vercel finds the entrypoint by reading this file
# without running it, and doesn't see an `app` assigned inside a block.
app: FastAPI = build_app()
