import logging
from typing import Annotated

from fastapi import APIRouter, Cookie, Query, Response, status
from fastapi.responses import RedirectResponse

from app.api.deps import AppSettings, DbSession, GitHubClient, OptionalUser, SessionCookie
from app.core.config import Settings
from app.core.security import (
    OAUTH_STATE_COOKIE,
    OAUTH_STATE_MAX_AGE_SECONDS,
    SESSION_COOKIE,
    new_pkce_verifier,
    new_token,
    pkce_challenge,
    sign_state,
    verifier_for_state,
)
from app.schemas.api import AuthStatus, UserOut
from app.services.auth import create_session, revoke_session, upsert_github_user
from app.services.github.oauth import GitHubOAuthError

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger("ardiground.auth")

STATE_COOKIE_PATH = "/api/v1/auth/github"


def _login_redirect(settings: Settings, error: str) -> RedirectResponse:
    response = RedirectResponse(
        f"{settings.public_base_url}/login?error={error}", status.HTTP_303_SEE_OTHER
    )
    response.delete_cookie(OAUTH_STATE_COOKIE, path=STATE_COOKIE_PATH)
    return response


@router.get("/github/login", include_in_schema=False)
def github_login(settings: AppSettings, github: GitHubClient) -> RedirectResponse:
    if not settings.github_configured:
        return _login_redirect(settings, "github_not_configured")
    state = new_token()
    verifier = new_pkce_verifier()
    response = RedirectResponse(
        github.authorize_url(state, pkce_challenge(verifier)), status.HTTP_303_SEE_OTHER
    )
    response.set_cookie(
        OAUTH_STATE_COOKIE,
        sign_state(settings, state, verifier),
        max_age=OAUTH_STATE_MAX_AGE_SECONDS,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path=STATE_COOKIE_PATH,
    )
    return response


@router.get("/github/callback", include_in_schema=False)
def github_callback(
    db: DbSession,
    settings: AppSettings,
    github: GitHubClient,
    code: Annotated[str, Query(max_length=512)] = "",
    state: Annotated[str, Query(max_length=512)] = "",
    error: Annotated[str | None, Query(max_length=128)] = None,
    state_cookie: Annotated[str | None, Cookie(alias=OAUTH_STATE_COOKIE)] = None,
) -> RedirectResponse:
    verifier = verifier_for_state(settings, state_cookie, state)
    if verifier is None:
        return _login_redirect(settings, "invalid_state")
    if error == "access_denied":
        return _login_redirect(settings, "access_denied")
    if error or not code:
        return _login_redirect(settings, "github_error")
    try:
        token = github.exchange_code(code, verifier)
        profile = github.get_user(token.access_token)
    except GitHubOAuthError as exc:
        logger.warning("github sign-in failed: %s", exc)
        return _login_redirect(settings, "github_error")

    user = upsert_github_user(db, settings, profile, token)
    session_token = create_session(db, settings, user)
    db.commit()

    response = RedirectResponse(f"{settings.public_base_url}/dashboard", status.HTTP_303_SEE_OTHER)
    response.delete_cookie(OAUTH_STATE_COOKIE, path=STATE_COOKIE_PATH)
    response.set_cookie(
        SESSION_COOKIE,
        session_token,
        max_age=settings.session_ttl_hours * 3600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )
    return response


@router.get("/me", response_model=AuthStatus)
def me(user: OptionalUser, settings: AppSettings) -> AuthStatus:
    return AuthStatus(
        authenticated=user is not None,
        user=UserOut.model_validate(user) if user else None,
        github_configured=settings.github_configured,
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(db: DbSession, token: SessionCookie = None) -> Response:
    revoke_session(db, token)
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    response.delete_cookie(SESSION_COOKIE, path="/")
    return response
