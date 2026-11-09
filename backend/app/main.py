from fastapi import APIRouter, FastAPI
from sqlalchemy import text

from app.api.deps import DbSession
from app.api.v1 import ai, auth, hardware, projects, workspace
from app.core.config import get_settings
from app.core.errors import AppError, register_error_handlers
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
    api.include_router(projects.router)
    api.include_router(hardware.router)
    api.include_router(ai.router)
    api.include_router(workspace.router)
    app.include_router(api)

    @app.get("/health", tags=["health"])
    def health(db: DbSession) -> dict[str, str]:
        try:
            db.execute(text("SELECT 1"))
        except Exception as exc:
            raise AppError(503, "database_unavailable", "Database is unavailable.") from exc
        return {"status": "ok"}

    return app


app = create_app()
