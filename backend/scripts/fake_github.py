"""A local stand-in for GitHub's OAuth endpoints, for development and E2E tests only.

It lets the real OAuth code path run without GitHub credentials. Production settings refuse
overridden GitHub endpoints, so this cannot be pointed at from a production deployment.
"""

import html
import secrets
from urllib.parse import urlencode

import uvicorn
from fastapi import FastAPI, Form, Header, HTTPException
from fastapi.responses import HTMLResponse, RedirectResponse

app = FastAPI()
codes: set[str] = set()
tokens: set[str] = set()
PROFILE = {
    "id": 424242,
    "login": "local-maker",
    "name": "Local Maker (simulated GitHub user)",
    "email": None,
    "avatar_url": None,
}


@app.get("/login/oauth/authorize", response_class=HTMLResponse)
def authorize(redirect_uri: str, state: str) -> str:
    code = secrets.token_urlsafe(16)
    codes.add(code)
    target = html.escape(f"{redirect_uri}?{urlencode({'code': code, 'state': state})}")
    return (
        "<!doctype html><title>Simulated GitHub</title>"
        "<body style='font-family:sans-serif;background:#0B0F14;color:#E6EDF3;padding:4rem'>"
        "<h1>Simulated GitHub sign-in</h1>"
        "<p>This is the local development stand-in, not GitHub.</p>"
        f"<a id='authorize' style='color:#22D3EE' href='{target}'>Authorize local-maker</a>"
    )


@app.post("/login/oauth/access_token")
def access_token(code: str = Form()) -> dict[str, str]:
    if code not in codes:
        return {"error": "bad_verification_code"}
    codes.discard(code)
    token = secrets.token_urlsafe(24)
    tokens.add(token)
    return {"access_token": token, "scope": "read:user", "token_type": "bearer"}


@app.get("/user")
def user(authorization: str = Header()) -> dict[str, object]:
    if authorization.removeprefix("Bearer ") not in tokens:
        raise HTTPException(401)
    return PROFILE


@app.get("/")
def root() -> RedirectResponse:
    return RedirectResponse("/docs")


def serve(port: int) -> None:
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    serve(8100)
