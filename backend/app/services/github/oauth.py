"""GitHub OAuth web application flow. All token handling stays on the server."""

from dataclasses import dataclass
from urllib.parse import urlencode

import httpx

from app.core.config import Settings

OAUTH_SCOPES = "read:user"
# GitHub returns people to this page of the web app, which hands the code to
# /api/v1/auth/github/callback. Register {PUBLIC_BASE_URL}{OAUTH_CALLBACK_PATH} with GitHub.
OAUTH_CALLBACK_PATH = "/auth/github/callback"


class GitHubOAuthError(Exception):
    """GitHub rejected the exchange or could not be reached."""


@dataclass(frozen=True)
class GitHubToken:
    access_token: str
    scopes: str


@dataclass(frozen=True)
class GitHubUser:
    id: str
    login: str
    name: str | None
    email: str | None
    avatar_url: str | None


class GitHubOAuthClient:
    def __init__(self, settings: Settings, transport: httpx.BaseTransport | None = None) -> None:
        self._settings = settings
        self._http = httpx.Client(timeout=settings.github_timeout_seconds, transport=transport)

    def redirect_uri(self, base_url: str | None = None) -> str:
        """The web app's callback page; GitHub must have it registered as a callback URL."""
        base = (base_url or self._settings.public_base_url).rstrip("/")
        return f"{base}{OAUTH_CALLBACK_PATH}"

    def authorize_url(self, state: str, code_challenge: str, base_url: str | None = None) -> str:
        query = urlencode(
            {
                "client_id": self._settings.github_client_id,
                "redirect_uri": self.redirect_uri(base_url),
                "scope": OAUTH_SCOPES,
                "state": state,
                "code_challenge": code_challenge,
                "code_challenge_method": "S256",
                "allow_signup": "true",
            }
        )
        return f"{self._settings.github_web_base}/login/oauth/authorize?{query}"

    def exchange_code(
        self, code: str, code_verifier: str, base_url: str | None = None
    ) -> GitHubToken:
        try:
            response = self._http.post(
                f"{self._settings.github_web_base}/login/oauth/access_token",
                headers={"Accept": "application/json"},
                data={
                    "client_id": self._settings.github_client_id,
                    "client_secret": self._settings.github_client_secret.get_secret_value(),
                    "code": code,
                    "code_verifier": code_verifier,
                    "redirect_uri": self.redirect_uri(base_url),
                },
            )
            response.raise_for_status()
            # GitHub reports failed exchanges as HTTP 200 with an `error` field.
            payload = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise GitHubOAuthError("token exchange failed") from exc
        token = payload.get("access_token") if isinstance(payload, dict) else None
        if not token:
            raise GitHubOAuthError("token exchange rejected")
        return GitHubToken(access_token=token, scopes=str(payload.get("scope", "")))

    def get_user(self, access_token: str) -> GitHubUser:
        try:
            response = self._http.get(
                f"{self._settings.github_api_base}/user",
                headers={
                    "Accept": "application/vnd.github+json",
                    "Authorization": f"Bearer {access_token}",
                    "X-GitHub-Api-Version": "2022-11-28",
                },
            )
            response.raise_for_status()
            payload = response.json()
            return GitHubUser(
                id=str(payload["id"]),
                login=str(payload["login"]),
                name=payload.get("name"),
                email=payload.get("email"),
                avatar_url=payload.get("avatar_url"),
            )
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
            raise GitHubOAuthError("could not read GitHub profile") from exc
