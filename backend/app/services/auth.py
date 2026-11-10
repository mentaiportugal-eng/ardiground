from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session, joinedload

from app.core.config import Settings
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
