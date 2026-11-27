import logging
from typing import Annotated

from fastapi import APIRouter, Cookie, Query, Response, status
from fastapi.responses import RedirectResponse

from app.api.deps import AppSettings, DbSession, GitHubClient, OptionalUser, SessionCookie
from app.core.config import Settings, WebApp
from app.core.errors import AppError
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
from app.schemas.api import AccountOut, AuthStatus, PasswordSignIn, UserOut
from app.services.auth import (
    PasswordRefused,
    create_session,
    password_user,
    revoke_session,
    upsert_github_user,
)
from app.services.github.oauth import GitHubOAuthError
from app.services.organizations import account_of

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger("ardiground.auth")

STATE_COOKIE_PATH = "/api/v1/auth/github"


def _base_url(settings: Settings, web_app: WebApp) -> str:
    return settings.base_url_for(web_app) or settings.public_base_url.rstrip("/")


def _login_redirect(settings: Settings, error: str, web_app: WebApp = "web") -> RedirectResponse:
    response = RedirectResponse(
        f"{_base_url(settings, web_app)}/login?error={error}", status.HTTP_303_SEE_OTHER
    )
    response.delete_cookie(OAUTH_STATE_COOKIE, path=STATE_COOKIE_PATH)
    return response


@router.get("/github/login", include_in_schema=False)
def github_login(
    settings: AppSettings, github: GitHubClient, app: WebApp = "web"
) -> RedirectResponse:
    """Starts GitHub sign-in for the web app (default) or the backoffice (?app=backoffice)."""
    if app == "backoffice" and settings.base_url_for("backoffice") is None:
        raise AppError(
            status.HTTP_404_NOT_FOUND,
            "backoffice_not_configured",
            "The backoffice address isn't set on this server (BACKOFFICE_BASE_URL).",
        )
    if not settings.github_configured:
        return _login_redirect(settings, "github_not_configured", app)
    state = new_token()
    verifier = new_pkce_verifier()
    response = RedirectResponse(
        github.authorize_url(state, pkce_challenge(verifier), _base_url(settings, app)),
        status.HTTP_303_SEE_OTHER,
    )
    response.set_cookie(
        OAUTH_STATE_COOKIE,
        sign_state(settings, state, verifier, app),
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
    checked = verifier_for_state(settings, state_cookie, state)
    if checked is None:
        return _login_redirect(settings, "invalid_state")
    verifier, signed_app = checked
    web_app: WebApp = "backoffice" if signed_app == "backoffice" else "web"
    if error == "access_denied":
        return _login_redirect(settings, "access_denied", web_app)
    if error or not code:
        return _login_redirect(settings, "github_error", web_app)
    base_url = _base_url(settings, web_app)
    try:
        token = github.exchange_code(code, verifier, base_url)
        profile = github.get_user(token.access_token)
    except GitHubOAuthError as exc:
        logger.warning("github sign-in failed: %s", exc)
        return _login_redirect(settings, "github_error", web_app)

    user = upsert_github_user(db, settings, profile, token)
    if user.disabled_at is not None:
        db.commit()
        return _login_redirect(settings, "account_disabled", web_app)
    session_token = create_session(db, settings, user)
    db.commit()

    landing = f"{base_url}/" if web_app == "backoffice" else f"{base_url}/dashboard"
    response = RedirectResponse(landing, status.HTTP_303_SEE_OTHER)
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


def _set_session_cookie(response: Response, settings: Settings, token: str) -> None:
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=settings.session_ttl_hours * 3600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )


@router.post("/password", response_model=AuthStatus)
def password_sign_in(
    body: PasswordSignIn, db: DbSession, settings: AppSettings, response: Response
) -> AuthStatus:
    """Backoffice sign-in. Only admins with a password set can use it."""
    try:
        user = password_user(db, body.username, body.password)
    except PasswordRefused as refused:
        db.commit()  # keeps the failed-attempt count
        raise AppError(status.HTTP_401_UNAUTHORIZED, refused.code, refused.message) from None
    token = create_session(db, settings, user)
    db.commit()
    _set_session_cookie(response, settings, token)
    return AuthStatus(
        authenticated=True,
        user=UserOut.model_validate(user),
        github_configured=settings.github_configured,
    )


@router.get("/me", response_model=AuthStatus)
def me(db: DbSession, user: OptionalUser, settings: AppSettings) -> AuthStatus:
    return AuthStatus(
        authenticated=user is not None,
        user=UserOut.model_validate(user) if user else None,
        github_configured=settings.github_configured,
        account=AccountOut(**account_of(db, user, settings)) if user else None,
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(db: DbSession, token: SessionCookie = None) -> Response:
    revoke_session(db, token)
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    response.delete_cookie(SESSION_COOKIE, path="/")
    return response
