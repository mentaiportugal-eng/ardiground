from typing import Annotated

from fastapi import Cookie, Depends, Request, status
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.db import get_db
from app.core.errors import AppError
from app.core.security import SESSION_COOKIE
from app.models import User
from app.services import trials
from app.services.auth import user_for_session
from app.services.github.oauth import GitHubOAuthClient

DbSession = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_settings)]
SessionCookie = Annotated[str | None, Cookie(alias=SESSION_COOKIE)]


def get_github_client(settings: AppSettings) -> GitHubOAuthClient:
    return GitHubOAuthClient(settings)


def get_optional_user(db: DbSession, token: SessionCookie = None) -> User | None:
    return user_for_session(db, token)


OptionalUser = Annotated[User | None, Depends(get_optional_user)]


def get_current_user(user: OptionalUser) -> User:
    if user is None:
        raise AppError(status.HTTP_401_UNAUTHORIZED, "not_authenticated", "Sign in to continue.")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def get_admin_user(user: CurrentUser) -> User:
    if not user.is_admin:
        raise AppError(
            status.HTTP_403_FORBIDDEN, "admin_only", "Only admins can open the backoffice."
        )
    return user


AdminUser = Annotated[User, Depends(get_admin_user)]
GitHubClient = Annotated[GitHubOAuthClient, Depends(get_github_client)]


def workspace_access(db: DbSession, settings: AppSettings, user: OptionalUser) -> trials.Guard:
    """Router dependency: no workspace after a trial ends, or without an invitation."""
    return trials.require_access(db, settings, user)


def counted_lookup(
    request: Request, guard: Annotated[trials.Guard, Depends(workspace_access)], db: DbSession
) -> None:
    """Router dependency for catalogue and library reads: each GET counts against a trial's
    daily limit."""
    if request.method == "GET":
        trials.count_lookup(db, guard)


WorkspaceAccess = Depends(workspace_access)
CountedLookup = Depends(counted_lookup)
