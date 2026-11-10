import base64
import hashlib
import secrets

from cryptography.fernet import Fernet
from itsdangerous import BadSignature, URLSafeTimedSerializer

from app.core.config import Settings

SESSION_COOKIE = "ardiground_session"
OAUTH_STATE_COOKIE = "ardiground_oauth_state"
OAUTH_STATE_MAX_AGE_SECONDS = 600


def new_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    """Session tokens are high-entropy, so a fast hash is sufficient for at-rest storage."""
    return hashlib.sha256(token.encode()).hexdigest()


def encrypt_secret(settings: Settings, plaintext: str) -> str:
    return (
        Fernet(settings.token_encryption_key.get_secret_value().encode())
        .encrypt(plaintext.encode())
        .decode()
    )


def decrypt_secret(settings: Settings, ciphertext: str) -> str:
    return (
        Fernet(settings.token_encryption_key.get_secret_value().encode())
        .decrypt(ciphertext.encode())
        .decode()
    )


def _state_serializer(settings: Settings) -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(settings.secret_key.get_secret_value(), salt="oauth-state")


def new_pkce_verifier() -> str:
    return secrets.token_urlsafe(64)


def pkce_challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def sign_state(settings: Settings, state: str, verifier: str, web_app: str = "web") -> str:
    """The sign-in cookie: the state, the PKCE verifier and which web app started sign-in."""
    return _state_serializer(settings).dumps({"state": state, "verifier": verifier, "app": web_app})


def verifier_for_state(
    settings: Settings, signed_cookie: str | None, returned_state: str
) -> tuple[str, str] | None:
    """The PKCE verifier and web app if the callback's state matches the cookie, else None."""
    if not signed_cookie or not returned_state:
        return None
    try:
        payload = _state_serializer(settings).loads(
            signed_cookie, max_age=OAUTH_STATE_MAX_AGE_SECONDS
        )
    except BadSignature:
        return None
    if not secrets.compare_digest(str(payload["state"]), returned_state):
        return None
    web_app = "backoffice" if payload.get("app") == "backoffice" else "web"
    return str(payload["verifier"]), web_app
