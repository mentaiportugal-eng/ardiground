"""People see their AI use against their plan's 24-hour limit; managers see their members'."""

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import AIUsageEvent, User


def spend(db: Session, username: str, tokens: int, hours_ago: float = 1) -> None:
    user = db.scalar(select(User).where(User.username == username))
    assert user is not None
    db.add(
        AIUsageEvent(
            user_id=user.id,
            stage="analyze",
            provider="anthropic",
            model="test",
            input_tokens=tokens,
            output_tokens=0,
            created_at=datetime.now(UTC) - timedelta(hours=hours_ago),
        )
    )
    db.commit()


def test_nothing_used_yet(authed: TestClient) -> None:
    usage = authed.get("/api/v1/account/ai-usage").json()
    limit = get_settings().ai_daily_tokens_per_user
    assert usage["used_24h"] == 0 and usage["limit_24h"] == limit
    assert usage["remaining_24h"] == limit and usage["exhausted"] is False
    assert usage["frees_from"] is None and len(usage["by_day"]) == 7


def test_only_the_last_24_hours_count(authed: TestClient, db: Session) -> None:
    spend(db, "ada", 1000, hours_ago=2)
    spend(db, "ada", 500, hours_ago=30)  # older than the window: counted in history only
    usage = authed.get("/api/v1/account/ai-usage").json()
    assert usage["used_24h"] == 1000
    assert sum(d["tokens"] for d in usage["by_day"]) == 1500
    frees = datetime.fromisoformat(usage["frees_from"])
    assert timedelta(hours=21) < frees - datetime.now(UTC) < timedelta(hours=23)


def test_exhausted_at_the_plan_limit(authed: TestClient, db: Session) -> None:
    authed.post(
        "/api/v1/organizations", json={"name": "Acme", "plan_code": "team"}
    )  # Team: 600,000 a day each
    spend(db, "ada", 600_000)
    usage = authed.get("/api/v1/account/ai-usage").json()
    assert usage["limit_24h"] == 600_000
    assert usage["remaining_24h"] == 0 and usage["exhausted"] is True


def test_managers_see_members_usage_members_do_not(
    authed: TestClient, other_user: TestClient, db: Session
) -> None:
    authed.post("/api/v1/organizations", json={"name": "Acme", "plan_code": "team"})
    token = authed.post("/api/v1/organization/invites", json={"role": "member"}).json()["token"]
    other_user.post(f"/api/v1/invites/{token}/accept")
    spend(db, "grace", 4200)

    as_owner = {m["username"]: m for m in authed.get("/api/v1/organization/members").json()}
    assert as_owner["grace"]["ai_tokens_24h"] == 4200 and as_owner["ada"]["ai_tokens_24h"] == 0
    as_member = other_user.get("/api/v1/organization/members").json()
    assert all(m["ai_tokens_24h"] is None for m in as_member)


def test_signed_out_people_get_401(client: TestClient) -> None:
    assert client.get("/api/v1/account/ai-usage").status_code == 401
