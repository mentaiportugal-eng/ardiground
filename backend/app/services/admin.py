"""The backoffice's queries and changes, plus a command line for granting the first admin.

    python -m app.services.admin list
    python -m app.services.admin create <username>          a backoffice admin with a password
    python -m app.services.admin set-password <username>
    python -m app.services.admin grant <github-login>
    python -m app.services.admin revoke <github-login>

The command line uses DATABASE_URL, like the server does. `create` and `set-password` read the
password from ARDIGROUND_NEW_PASSWORD, or ask for it (scripts/admin.sh asks without echoing it).
"""

import argparse
import getpass
import os
import sys
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import status
from sqlalchemy import Date, cast, func, or_, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import AppError, not_found
from app.core.passwords import hash_password, password_problem
from app.models import (
    AdminAction,
    AIUsageEvent,
    Component,
    HardwareSubmission,
    Project,
    User,
    UserSession,
)
from app.services.auth import revoke_all_sessions

COMMAND_LINE = "command line"


def record(
    db: Session,
    actor: User | None,
    action: str,
    target: User,
    detail: dict[str, Any] | None = None,
) -> None:
    """Adds the change to the activity log. The caller commits it with the change itself."""
    db.add(
        AdminAction(
            actor_id=actor.id if actor else None,
            actor_username=actor.username if actor else COMMAND_LINE,
            action=action,
            target_type="user",
            target_id=str(target.id),
            target_label=target.username[:255],
            detail=detail or {},
        )
    )


def _count(db: Session, statement: Any) -> int:
    return int(db.scalar(statement) or 0)


def _contains(text: str) -> str:
    """An ILIKE pattern that matches `text` literally, wildcards included."""
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _ai_tokens() -> Any:
    return func.coalesce(func.sum(AIUsageEvent.input_tokens + AIUsageEvent.output_tokens), 0)


def overview(db: Session, settings: Settings) -> dict[str, Any]:
    now = datetime.now(UTC)
    week_ago = now - timedelta(days=7)
    users = select(func.count()).select_from(User)
    projects = select(func.count()).select_from(Project)
    return {
        "users": _count(db, users),
        "admins": _count(db, users.where(User.is_admin)),
        "disabled_users": _count(db, users.where(User.disabled_at.is_not(None))),
        "new_users_7d": _count(db, users.where(User.created_at >= week_ago)),
        "signed_in_users": _count(
            db,
            select(func.count(func.distinct(UserSession.user_id))).where(
                UserSession.expires_at > now
            ),
        ),
        "projects": _count(db, projects),
        "active_projects": _count(db, projects.where(Project.status == "active")),
        "new_projects_7d": _count(db, projects.where(Project.created_at >= week_ago)),
        "ai_tokens_24h": _count(
            db, select(_ai_tokens()).where(AIUsageEvent.created_at >= now - timedelta(hours=24))
        ),
        "ai_token_limit_24h": settings.ai_daily_tokens_global,
        "pending_submissions": _count(
            db,
            select(func.count())
            .select_from(HardwareSubmission)
            .where(HardwareSubmission.status == "pending"),
        ),
        "catalogue_components": _count(db, select(func.count()).select_from(Component)),
        "recent_actions": list(
            db.scalars(select(AdminAction).order_by(AdminAction.created_at.desc()).limit(8))
        ),
    }


def list_users(
    db: Session, actor: User, q: str, which: str, page: int, page_size: int
) -> dict[str, Any]:
    project_count = (
        select(func.count())
        .select_from(Project)
        .where(Project.owner_id == User.id)
        .correlate(User)
        .scalar_subquery()
    )
    ai_tokens_7d = (
        select(_ai_tokens())
        .where(
            AIUsageEvent.user_id == User.id,
            AIUsageEvent.created_at >= datetime.now(UTC) - timedelta(days=7),
        )
        .correlate(User)
        .scalar_subquery()
    )
    conditions: list[Any] = []
    if q:
        pattern = _contains(q)
        conditions.append(
            or_(
                User.username.ilike(pattern, escape="\\"),
                User.display_name.ilike(pattern, escape="\\"),
                User.email.ilike(pattern, escape="\\"),
            )
        )
    if which == "admins":
        conditions.append(User.is_admin)
    elif which == "disabled":
        conditions.append(User.disabled_at.is_not(None))
    rows = db.execute(
        select(User, project_count, ai_tokens_7d)
        .where(*conditions)
        .order_by(User.created_at.desc(), User.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [user_row(user, projects, tokens, actor) for user, projects, tokens in rows],
        "total": _count(db, select(func.count()).select_from(User).where(*conditions)),
        "page": page,
        "page_size": page_size,
    }


def user_row(user: User, project_count: int, ai_tokens_7d: int, actor: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "username": user.username,
        "display_name": user.display_name,
        "email": user.email,
        "avatar_url": user.avatar_url,
        "created_at": user.created_at,
        "last_sign_in_at": user.last_sign_in_at,
        "is_admin": user.is_admin,
        "disabled_at": user.disabled_at,
        "project_count": int(project_count or 0),
        "ai_tokens_7d": int(ai_tokens_7d or 0),
        "is_you": user.id == actor.id,
    }


def user_detail(db: Session, actor: User, user: User) -> dict[str, Any]:
    projects = _count(
        db, select(func.count()).select_from(Project).where(Project.owner_id == user.id)
    )
    tokens = _count(
        db,
        select(_ai_tokens()).where(
            AIUsageEvent.user_id == user.id,
            AIUsageEvent.created_at >= datetime.now(UTC) - timedelta(days=7),
        ),
    )
    return user_row(user, projects, tokens, actor)


def get_user(db: Session, user_id: uuid.UUID) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise not_found("User")
    return user


def update_user(
    db: Session, actor: User, target: User, *, is_admin: bool | None, disabled: bool | None
) -> None:
    if target.id == actor.id and (is_admin is False or disabled):
        # The admin making a change always stays an admin who can sign in, so the
        # backoffice can never be left without one.
        raise AppError(
            status.HTTP_409_CONFLICT,
            "own_account",
            "You can't remove your own admin access or disable your own account.",
        )
    if is_admin is not None and is_admin != target.is_admin:
        target.is_admin = is_admin
        record(db, actor, "grant_admin" if is_admin else "revoke_admin", target)
    if disabled is not None and disabled != (target.disabled_at is not None):
        if disabled:
            target.disabled_at = datetime.now(UTC)
            ended = revoke_all_sessions(db, target)
            record(db, actor, "disable_user", target, {"sessions_ended": ended})
        else:
            target.disabled_at = None
            record(db, actor, "enable_user", target)
    db.commit()


def sign_out_user(db: Session, actor: User, target: User) -> int:
    ended = revoke_all_sessions(db, target)
    record(db, actor, "sign_out_user", target, {"sessions_ended": ended})
    db.commit()
    return ended


def list_projects(db: Session, q: str, page: int, page_size: int) -> dict[str, Any]:
    conditions: list[Any] = []
    if q:
        pattern = _contains(q)
        conditions.append(
            or_(Project.name.ilike(pattern, escape="\\"), User.username.ilike(pattern, escape="\\"))
        )
    base = select(Project, User.username).join(User, User.id == Project.owner_id).where(*conditions)
    rows = db.execute(
        base.order_by(Project.updated_at.desc(), Project.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [
            {
                "id": project.id,
                "name": project.name,
                "owner_id": project.owner_id,
                "owner_username": username,
                "visibility": project.visibility,
                "status": project.status,
                "revision": project.revision,
                "component_count": project.component_count,
                "created_at": project.created_at,
                "updated_at": project.updated_at,
            }
            for project, username in rows
        ],
        "total": _count(db, select(func.count()).select_from(base.subquery())),
        "page": page,
        "page_size": page_size,
    }


def usage(db: Session, settings: Settings, days: int) -> dict[str, Any]:
    """AI tokens per UTC day for the last `days` days (today included), and the top users."""
    first = datetime.now(UTC).date() - timedelta(days=days - 1)
    since = datetime.combine(first, datetime.min.time(), tzinfo=UTC)
    day = cast(func.timezone("UTC", AIUsageEvent.created_at), Date)
    totals = {
        row.day: row
        for row in db.execute(
            select(
                day.label("day"),
                func.sum(AIUsageEvent.input_tokens).label("input_tokens"),
                func.sum(AIUsageEvent.output_tokens).label("output_tokens"),
                func.count().label("requests"),
            )
            .where(AIUsageEvent.created_at >= since)
            .group_by(day)
        )
    }
    by_day = []
    for offset in range(days):
        current = first + timedelta(days=offset)
        row = totals.get(current)
        by_day.append(
            {
                "day": current,
                "input_tokens": int(row.input_tokens) if row else 0,
                "output_tokens": int(row.output_tokens) if row else 0,
                "requests": int(row.requests) if row else 0,
            }
        )
    tokens = func.sum(AIUsageEvent.input_tokens + AIUsageEvent.output_tokens)
    top = db.execute(
        select(User.id, User.username, tokens.label("tokens"), func.count().label("requests"))
        .join(User, User.id == AIUsageEvent.user_id)
        .where(AIUsageEvent.created_at >= since)
        .group_by(User.id, User.username)
        .order_by(tokens.desc(), User.username)
        .limit(10)
    ).all()
    return {
        "days": days,
        "by_day": by_day,
        "top_users": [
            {
                "user_id": row.id,
                "username": row.username,
                "tokens": int(row.tokens),
                "requests": int(row.requests),
            }
            for row in top
        ],
        "daily_tokens_per_user": settings.ai_daily_tokens_per_user,
        "daily_tokens_global": settings.ai_daily_tokens_global,
    }


def list_actions(db: Session, page: int, page_size: int) -> dict[str, Any]:
    return {
        "items": list(
            db.scalars(
                select(AdminAction)
                .order_by(AdminAction.created_at.desc(), AdminAction.id)
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        ),
        "total": _count(db, select(func.count()).select_from(AdminAction)),
        "page": page,
        "page_size": page_size,
    }


def set_admin_by_login(db: Session, login: str, grant: bool) -> str:
    """For the command line. Returns what happened, or raises LookupError."""
    matches = db.scalars(select(User).where(func.lower(User.username) == login.lower())).all()
    if len(matches) != 1:
        raise LookupError(
            f"No account has signed in as '{login}'. They must sign in to Ardiground once first."
        )
    user = matches[0]
    if user.is_admin == grant:
        return f"{user.username} {'is already' if grant else 'is not'} an admin."
    user.is_admin = grant
    record(db, None, "grant_admin" if grant else "revoke_admin", user)
    db.commit()
    return f"{user.username} {'is now' if grant else 'is no longer'} an admin."


def _one_user(db: Session, username: str) -> User:
    # populate_existing: always the database's current values, so writing back a cleared
    # lock is never skipped because a cached copy already looked cleared.
    matches = db.scalars(
        select(User)
        .where(func.lower(User.username) == username.lower())
        .execution_options(populate_existing=True)
    ).all()
    if len(matches) != 1:
        raise LookupError(f"No single account is called '{username}'.")
    return matches[0]


def create_password_admin(db: Session, username: str, password: str) -> str:
    """A new admin who signs in to the backoffice with a username and password."""
    username = username.strip()
    if not username or len(username) > 100:
        raise ValueError("Use a username of 1 to 100 characters.")
    problem = password_problem(password)
    if problem:
        raise ValueError(problem)
    taken = db.scalar(select(User.id).where(func.lower(User.username) == username.lower()))
    if taken is not None:
        raise ValueError(
            f"An account called '{username}' already exists."
            " Use set-password to give it a password."
        )
    user = User(
        username=username,
        display_name=username,
        is_admin=True,
        password_hash=hash_password(password),
    )
    db.add(user)
    db.flush()
    record(db, None, "create_admin", user)
    db.commit()
    return f"{user.username} can now sign in to the backoffice."


def set_password(db: Session, username: str, password: str) -> str:
    problem = password_problem(password)
    if problem:
        raise ValueError(problem)
    user = _one_user(db, username)
    user.password_hash = hash_password(password)
    user.failed_sign_ins = 0
    user.locked_until = None
    record(db, None, "set_password", user)
    db.commit()
    note = "" if user.is_admin else " They aren't an admin, so they can't sign in until granted."
    return f"{user.username}'s backoffice password is set.{note}"


def _new_password() -> str:
    given = os.environ.get("ARDIGROUND_NEW_PASSWORD")
    if given is not None:
        return given
    first = getpass.getpass("New password: ")
    if getpass.getpass("Repeat it: ") != first:
        raise ValueError("The two passwords don't match.")
    return first


def main(argv: list[str] | None = None) -> int:
    from app.core.db import get_session_factory

    parser = argparse.ArgumentParser(prog="python -m app.services.admin")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("list", help="list the admins")
    for name in ("grant", "revoke"):
        command = commands.add_parser(name, help=f"{name} admin access")
        command.add_argument("login", help="the person's GitHub login, as shown in Ardiground")
    for name, text in (
        ("create", "create a backoffice admin who signs in with a password"),
        ("set-password", "set or replace an account's backoffice password"),
    ):
        command = commands.add_parser(name, help=text)
        command.add_argument("username")
    args = parser.parse_args(argv)

    if args.command in ("create", "set-password"):
        with get_session_factory()() as db:
            try:
                password = _new_password()
                if args.command == "create":
                    print(create_password_admin(db, args.username, password))
                else:
                    print(set_password(db, args.username, password))
            except (ValueError, LookupError) as exc:
                print(exc, file=sys.stderr)
                return 1
        return 0

    with get_session_factory()() as db:
        if args.command == "list":
            admins = db.scalars(select(User).where(User.is_admin).order_by(User.username)).all()
            print("\n".join(user.username for user in admins) or "No admins yet.")
            return 0
        try:
            print(set_admin_by_login(db, args.login, args.command == "grant"))
        except LookupError as exc:
            print(exc, file=sys.stderr)
            return 1
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
