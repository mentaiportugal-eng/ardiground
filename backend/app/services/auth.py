from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, joinedload

from app.core.config import Settings
from app.core.passwords import verify_password
from app.core.security import encrypt_secret, hash_token, new_token
from app.models import ExternalAccount, User, UserSession
from app.services.github.oauth import GitHubToken, GitHubUser

PROVIDER_GITHUB = "github"


def upsert_github_user(
    db: Session, settings: Settings, profile: GitHubUser, token: GitHubToken
) -> User:
    account = db.scalar(
        select(ExternalAccount)
        .options(joinedload(ExternalAccount.user))
        .where(
            ExternalAccount.provider == PROVIDER_GITHUB,
            ExternalAccount.provider_account_id == profile.id,
        )
    )
    encrypted = encrypt_secret(settings, token.access_token)
    if account is None:
        user = User(username=profile.login)
        db.add(user)
        account = ExternalAccount(
            user=user,
            provider=PROVIDER_GITHUB,
            provider_account_id=profile.id,
            encrypted_access_token=encrypted,
            scopes=token.scopes,
        )
        db.add(account)
    else:
        user = account.user
        account.encrypted_access_token = encrypted
        account.scopes = token.scopes
    user.username = profile.login
    user.display_name = profile.name
    user.email = profile.email
    user.avatar_url = profile.avatar_url
    db.flush()
    return user


def create_session(db: Session, settings: Settings, user: User) -> str:
    """Create a session and return the cookie value; only its hash is persisted."""
    now = datetime.now(UTC)
    user.last_sign_in_at = now
    db.execute(
        delete(UserSession).where(UserSession.user_id == user.id, UserSession.expires_at <= now)
    )
    token = new_token()
    db.add(
        UserSession(
            user_id=user.id,
            token_hash=hash_token(token),
            expires_at=now + timedelta(hours=settings.session_ttl_hours),
        )
    )
    return token


def user_for_session(db: Session, token: str | None) -> User | None:
    if not token:
        return None
    return db.scalar(
        select(User)
        .join(UserSession, UserSession.user_id == User.id)
        .where(
            UserSession.token_hash == hash_token(token),
            UserSession.expires_at > datetime.now(UTC),
            User.disabled_at.is_(None),
        )
    )


def revoke_all_sessions(db: Session, user: User) -> int:
    """End every session the user has, on every device. Returns how many there were."""
    ended = db.scalars(
        delete(UserSession).where(UserSession.user_id == user.id).returning(UserSession.id)
    ).all()
    return len(ended)


def revoke_session(db: Session, token: str | None) -> None:
    if token:
        db.execute(delete(UserSession).where(UserSession.token_hash == hash_token(token)))
        db.commit()


MAX_FAILED_SIGN_INS = 5
LOCK_DURATION = timedelta(minutes=15)


class PasswordRefused(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


WRONG = PasswordRefused("invalid_credentials", "That username and password don't match.")


def password_user(db: Session, username: str, password: str) -> User:
    """The admin these credentials belong to, or PasswordRefused.

    After MAX_FAILED_SIGN_INS wrong passwords in a row the account is locked for
    LOCK_DURATION. Unknown usernames get the same answer, after the same hashing time, as
    wrong passwords, so the form doesn't reveal which accounts exist.
    """
    now = datetime.now(UTC)
    user = db.scalar(
        select(User).where(
            func.lower(User.username) == username.lower(), User.password_hash.is_not(None)
        )
    )
    if user is not None and user.locked_until is not None and user.locked_until > now:
        raise PasswordRefused(
            "locked", "Too many wrong passwords. Wait 15 minutes, then try again."
        )
    if not verify_password(password, user.password_hash if user else None) or user is None:
        if user is not None:
            user.failed_sign_ins += 1
            if user.failed_sign_ins >= MAX_FAILED_SIGN_INS:
                user.failed_sign_ins = 0
                user.locked_until = now + LOCK_DURATION
        raise WRONG
    user.failed_sign_ins = 0
    user.locked_until = None
    if user.disabled_at is not None:
        raise PasswordRefused("account_disabled", "This account has been disabled.")
    if not user.is_admin:
        raise PasswordRefused("not_admin", "This account has no backoffice access.")
    return user
