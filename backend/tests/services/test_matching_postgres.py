import asyncio
import os
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select, text, update
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.models  # noqa: F401
from app.core.matching_config import MatchingSettings
from app.core.matching_errors import (
    MatchingConflictError,
    NotificationNotFoundError,
    ProposalNotFoundError,
)
from app.db.base import Base
from app.enums.matching import ParticipantDecision
from app.enums.notification import NotificationKind
from app.models.group import Group
from app.models.group_member import GroupMember
from app.models.matching import (
    MatchingRequest,
    MatchProposal,
    MatchProposalParticipant,
    Notification,
)
from app.models.profile import Profile
from app.models.user import User
from app.schemas.matching import MatchingRequestUpsert
from app.services import group as group_service
from app.services import my_groups
from app.services import notification as notification_service
from app.services.matching import engine as matching_engine
from app.services.matching import lifecycle
from app.services.matching.worker import MatchingWorker

TEST_URL = os.environ.get("MATCHING_TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(
    not TEST_URL, reason="MATCHING_TEST_DATABASE_URL not set (isolated PostgreSQL)"
)

ACCEPT = ParticipantDecision.ACCEPTED
DECLINE = ParticipantDecision.DECLINED

SETTINGS = MatchingSettings(
    worker_enabled=False,
    proposal_ttl_seconds=24 * 60 * 60,
    lock_retry_attempts=5,
    external_delivery_enabled=False,
)


def _guard(url: str) -> None:
    parsed = make_url(url)
    if "supabase" in (parsed.host or "") or "test" not in (parsed.database or ""):
        raise RuntimeError("Refusing to run destructive tests against this database")


@asynccontextmanager
async def harness():
    assert TEST_URL is not None
    _guard(TEST_URL)
    engine = create_async_engine(TEST_URL)
    async with engine.begin() as conn:
        await conn.execute(text("CREATE SCHEMA IF NOT EXISTS auth"))
        await conn.run_sync(Base.metadata.create_all)
        names = ", ".join(t.fullname for t in Base.metadata.sorted_tables)
        await conn.execute(text(f"TRUNCATE {names} CASCADE"))
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        yield factory
    finally:
        await engine.dispose()


def run(scenario):
    async def main():
        async with harness() as factory:
            await scenario(factory)

    asyncio.run(main())


async def make_user(factory, first_name: str) -> UUID:
    user_id = uuid4()
    async with factory() as s:
        await s.execute(
            text("INSERT INTO auth.users (id) VALUES (:id)"), {"id": user_id}
        )
        s.add(User(id=user_id, email=f"{user_id}@tum.de"))
        await s.flush()
        s.add(
            Profile(
                id=user_id,
                first_name=first_name,
                last_name="Tester",
                degree_program="Informatics",
                degree_level="Bachelor",
                semester=3,
                native_language="German",
            )
        )
        await s.commit()
    return user_id


def prefs(**changes) -> MatchingRequestUpsert:
    data = {
        "course": "Linear Algebra",
        "study_objectives": ["exam_preparation", "exercise_solving"],
        "academic_ambition": "balanced",
        "collaboration_preference": "peer_collaboration",
        "min_capacity": 2,
        "max_capacity": 5,
        "min_session_duration": 60,
        "max_session_duration": 120,
        "availability": [
            {"weekday": 1, "available_from": "14:00", "available_until": "17:00"}
        ],
        "meeting_formats": ["in_person", "online"],
        "campuses": ["garching"],
    }
    data.update(changes)
    return MatchingRequestUpsert(**data)


async def opt_in(factory, user_id: UUID, **changes):
    async with factory() as s:
        return await lifecycle.upsert_matching_request(
            s, user_id, prefs(**changes), settings=SETTINGS
        )


async def match(factory, request_id: UUID) -> UUID | None:
    async with factory() as s:
        return await matching_engine.try_match(s, request_id, settings=SETTINGS)


async def decide(factory, user_id, proposal_id, decision, now=None):
    async with factory() as s:
        return await lifecycle.decide_proposal(
            s, user_id, proposal_id, decision, now=now, settings=SETTINGS
        )


async def state(factory, user_id, now=None):
    async with factory() as s:
        return await lifecycle.get_matching_state(
            s, user_id, now=now, settings=SETTINGS
        )


async def count(factory, model, *where) -> int:
    async with factory() as s:
        return (
            await s.scalar(select(func.count()).select_from(model).where(*where)) or 0
        )


async def kinds(factory, user_id) -> list[str]:
    async with factory() as s:
        rows = await s.scalars(
            select(Notification.kind).where(Notification.user_id == user_id)
        )
        return sorted(rows)  #


async def pair(factory, **b_changes):
    a = await make_user(factory, "Anna")
    b = await make_user(factory, "Ben")
    state_a = await opt_in(factory, a)
    state_b = await opt_in(factory, b, **b_changes)
    return a, b, state_a.request_id, state_b.request_id


async def proposed_pair(factory):
    a, b, ra, rb = await pair(factory)
    proposal_id = await match(factory, ra)
    assert proposal_id is not None
    return a, b, ra, rb, proposal_id


def test_mutual_acceptance_creates_exactly_one_group():
    async def scenario(factory):
        a, b, ra, rb, pid = await proposed_pair(factory)

        sa, sb = await state(factory, a), await state(factory, b)
        assert sa.status == sb.status == "proposal_pending"
        assert sa.proposal_id == sb.proposal_id == pid

        async with factory() as s:
            view_a = await lifecycle.get_proposal(s, a, pid, settings=SETTINGS)
        async with factory() as s:
            view_b = await lifecycle.get_proposal(s, b, pid, settings=SETTINGS)
        assert view_a.group == view_b.group
        assert view_a.partner_display_name == "Ben T."
        assert view_a.expires_at - view_a.created_at == timedelta(hours=24)
        assert view_a.group.meeting_format == "online"
        assert view_a.group.max_members == 5

        first = await decide(factory, a, pid, ACCEPT)
        assert (first.status, first.my_decision, first.partner_decision) == (
            "pending",
            "accepted",
            "pending",
        )
        assert first.group_id is None
        assert await count(factory, Group) == 0

        second = await decide(factory, b, pid, ACCEPT)
        assert second.status == "completed" and second.group_id is not None
        assert await count(factory, Group) == 1
        assert (
            await count(factory, GroupMember, GroupMember.group_id == second.group_id)
            == 2
        )
        async with factory() as s:
            group = await s.get(Group, second.group_id)
            assert group.created_by is None
        assert (await state(factory, a)).status == "completed"
        assert (await state(factory, b)).proposal_id is None

        replay = await decide(factory, a, pid, ACCEPT)
        assert replay.group_id == second.group_id
        assert await count(factory, Group) == 1
        assert await kinds(factory, a) == ["match_completed", "match_proposed"]

        with pytest.raises(MatchingConflictError) as conflict:
            await decide(factory, a, pid, DECLINE)
        assert conflict.value.detail["code"] == "decision_conflict"

        async with factory() as s:
            listed = await my_groups.list_my_groups(s, a, limit=20, offset=0)
        assert [g.id for g in listed] == [second.group_id]
        assert listed[0].is_member and listed[0].member_count == 2

    run(scenario)


def test_simultaneous_accepts_create_one_group():
    async def scenario(factory):
        a, b, _, _, pid = await proposed_pair(factory)
        results = await asyncio.gather(
            decide(factory, a, pid, ACCEPT),
            decide(factory, b, pid, ACCEPT),
            decide(factory, b, pid, ACCEPT),
            return_exceptions=True,
        )
        assert not [r for r in results if isinstance(r, Exception)], results
        assert await count(factory, Group) == 1
        assert await count(factory, GroupMember) == 2
        assert (
            await count(factory, Notification, Notification.kind == "match_completed")
            == 2
        )

    run(scenario)


def test_unrelated_user_cannot_read_or_decide():
    async def scenario(factory):
        _, _, _, _, pid = await proposed_pair(factory)
        stranger = await make_user(factory, "Eve")
        await opt_in(factory, stranger)
        with pytest.raises(ProposalNotFoundError):
            async with factory() as s:
                await lifecycle.get_proposal(s, stranger, pid, settings=SETTINGS)
        with pytest.raises(ProposalNotFoundError):
            await decide(factory, stranger, pid, ACCEPT)

    run(scenario)


def test_stop_versus_second_accept():
    async def scenario(factory):
        a, b, ra, rb, pid = await proposed_pair(factory)
        await decide(factory, a, pid, ACCEPT)

        async def stop_a():
            async with factory() as s:
                return await lifecycle.stop_matching(s, a, settings=SETTINGS)

        results = await asyncio.gather(
            stop_a(), decide(factory, b, pid, ACCEPT), return_exceptions=True
        )
        async with factory() as s:
            proposal = await s.get(MatchProposal, pid)
        if proposal.status == "completed":
            assert await count(factory, Group) == 1
            assert (await state(factory, a)).status == "inactive"
        else:
            assert proposal.status == "cancelled"
            assert await count(factory, Group) == 0
            assert isinstance(results[1], MatchingConflictError)
            assert results[1].detail["code"] == "proposal_closed"
            assert (await state(factory, b)).status == "searching"

    run(scenario)


def test_edit_during_pending_cancels_and_releases_partner():
    async def scenario(factory):
        a, b, ra, rb, pid = await proposed_pair(factory)
        await decide(factory, b, pid, ACCEPT)
        edited = await opt_in(factory, a, max_capacity=4)
        assert edited.status == "searching" and edited.proposal_id is None
        async with factory() as s:
            proposal = await s.get(MatchProposal, pid)
            request_a = await s.get(MatchingRequest, ra)
        assert proposal.status == "cancelled"
        assert request_a.preference_version == 2
        assert (await state(factory, b)).status == "searching"
        assert "match_cancelled" in await kinds(factory, b)
        assert await match(factory, ra) is not None

    run(scenario)


def test_unchanged_put_is_a_no_op_while_pending():
    async def scenario(factory):
        a, _, ra, _, pid = await proposed_pair(factory)
        again = await opt_in(factory, a)
        assert again.status == "proposal_pending" and again.proposal_id == pid
        async with factory() as s:
            assert (await s.get(MatchingRequest, ra)).preference_version == 1

    run(scenario)


def test_concurrent_workers_create_one_proposal():
    async def scenario(factory):
        _, _, ra, rb = await pair(factory)
        results = await asyncio.gather(
            match(factory, ra), match(factory, rb), match(factory, ra)
        )
        assert len({r for r in results if r is not None}) == 1
        assert await count(factory, MatchProposal) == 1
        assert (
            await count(
                factory, MatchProposalParticipant, MatchProposalParticipant.active
            )
            == 2
        )

    run(scenario)


def test_concurrent_first_opt_in_creates_one_request():
    async def scenario(factory):
        a = await make_user(factory, "Anna")
        results = await asyncio.gather(opt_in(factory, a), opt_in(factory, a))
        assert results[0].request_id == results[1].request_id
        assert await count(factory, MatchingRequest) == 1

    run(scenario)


def test_expiry_boundary_and_suspension():
    async def scenario(factory):
        a, b, ra, rb, pid = await proposed_pair(factory)
        async with factory() as s:
            expires_at = (await s.get(MatchProposal, pid)).expires_at

        await decide(
            factory, a, pid, ACCEPT, now=expires_at - timedelta(microseconds=1)
        )
        with pytest.raises(MatchingConflictError) as late:
            await decide(factory, b, pid, ACCEPT, now=expires_at)
        assert late.value.detail["code"] == "proposal_expired"

        async with factory() as s:  # expiry was committed before the 409
            assert (await s.get(MatchProposal, pid)).status == "expired"
        assert (await state(factory, a)).status == "searching"
        assert (await state(factory, b)).status == "suspended"
        assert await kinds(factory, b) == [
            "match_expired",
            "match_proposed",
            "matching_suspended",
        ]
        assert (await decide(factory, a, pid, ACCEPT)).status == "expired"

        async with factory() as s:
            resumed = await lifecycle.resume_matching(s, b, settings=SETTINGS)
        assert resumed.status == "searching"
        assert resumed.preferences is not None
        assert await match(factory, ra) is None
        async with factory() as s:
            assert (
                await lifecycle.resume_matching(s, a, settings=SETTINGS)
            ).status == "searching"

    run(scenario)


def test_get_state_reconciles_due_proposal():
    async def scenario(factory):
        a, b, _, _, pid = await proposed_pair(factory)
        async with factory() as s:
            expires_at = (await s.get(MatchProposal, pid)).expires_at
        current = await state(factory, b, now=expires_at)
        assert current.status == "suspended" and current.proposal_id is None
        assert (await state(factory, a)).status == "suspended"

    run(scenario)


def test_decline_suppresses_until_preferences_change():
    async def scenario(factory):
        a, b, ra, rb, pid = await proposed_pair(factory)
        declined = await decide(factory, b, pid, DECLINE)
        assert declined.status == "declined"
        assert (await state(factory, a)).status == "searching"
        assert (await state(factory, b)).status == "searching"
        assert "match_declined" in await kinds(factory, a)
        assert await match(factory, ra) is None
        async with factory() as s:
            await lifecycle.stop_matching(s, b, settings=SETTINGS)
        await opt_in(factory, b)
        assert await match(factory, ra) is None

        await opt_in(factory, b, academic_ambition="high_achievement")
        assert await match(factory, ra) is not None

    run(scenario)


def test_resume_rules():
    async def scenario(factory):
        a = await make_user(factory, "Anna")
        async with factory() as s:
            with pytest.raises(MatchingConflictError) as never:
                await lifecycle.resume_matching(s, a, settings=SETTINGS)
        assert never.value.detail["code"] == "matching_not_resumable"
        await opt_in(factory, a)
        async with factory() as s:
            assert (
                await lifecycle.resume_matching(s, a, settings=SETTINGS)
            ).status == "searching"
        async with factory() as s:
            stopped = await lifecycle.stop_matching(s, a, settings=SETTINGS)
        assert stopped.status == "inactive" and stopped.preferences is not None
        async with factory() as s:
            with pytest.raises(MatchingConflictError):
                await lifecycle.resume_matching(s, a, settings=SETTINGS)
        async with factory() as s:  # repeat-safe stop
            assert (
                await lifecycle.stop_matching(s, a, settings=SETTINGS)
            ).status == "inactive"

    run(scenario)


def test_account_deletion_releases_survivor():
    async def scenario(factory):
        a, b, ra, rb, pid = await proposed_pair(factory)
        async with factory() as s:
            await s.execute(text("DELETE FROM auth.users WHERE id = :id"), {"id": b})
            await s.commit()
        worker = MatchingWorker(factory, settings=SETTINGS)
        counters = await worker.run_cycle()
        assert counters["incomplete"] == 1
        async with factory() as s:
            assert (await s.get(MatchProposal, pid)).status == "cancelled"
        assert (await state(factory, a)).status == "searching"
        assert "match_cancelled" in await kinds(factory, a)
        with pytest.raises(ProposalNotFoundError):
            async with factory() as s:
                await lifecycle.get_proposal(s, a, pid, settings=SETTINGS)

    run(scenario)


def test_group_creation_failure_rolls_back_second_acceptance(monkeypatch):
    async def scenario(factory):
        a, b, ra, rb, pid = await proposed_pair(factory)
        await decide(factory, a, pid, ACCEPT)

        async def explode(*args, **kwargs):
            raise RuntimeError("simulated failure")

        monkeypatch.setattr(group_service, "stage_study_group", explode)
        with pytest.raises(RuntimeError):
            await decide(factory, b, pid, ACCEPT)
        monkeypatch.undo()

        async with factory() as s:
            proposal = await s.get(MatchProposal, pid)
            participant_b = await s.get(MatchProposalParticipant, (pid, rb))
        assert proposal.status == "pending" and proposal.group_id is None
        assert participant_b.decision == "pending"
        assert await count(factory, Group) == 0
        assert (
            await count(factory, Notification, Notification.kind == "match_completed")
            == 0
        )
        assert (await decide(factory, b, pid, ACCEPT)).status == "completed"

    run(scenario)


def test_group_deletion_keeps_proposal_history():
    async def scenario(factory):
        a, b, _, _, pid = await proposed_pair(factory)
        await decide(factory, a, pid, ACCEPT)
        done = await decide(factory, b, pid, ACCEPT)
        for user_id in (a, b):
            async with factory() as s:
                await group_service.leave_group(s, user_id, done.group_id)
        assert await count(factory, Group) == 0
        async with factory() as s:
            history = await lifecycle.get_proposal(s, a, pid, settings=SETTINGS)
        assert history.status == "completed" and history.group_id is None

    run(scenario)


def test_worker_matches_and_expires():
    async def scenario(factory):
        a, b, ra, rb = await pair(factory)
        worker = MatchingWorker(factory, settings=SETTINGS)
        assert (await worker.run_cycle())["proposed"] == 1
        assert (await worker.run_cycle())["proposed"] == 0
        past = datetime.now(UTC) - timedelta(hours=1)
        async with factory() as s:
            await s.execute(
                update(MatchProposal).values(
                    created_at=past - timedelta(hours=24), expires_at=past
                )
            )
            await s.commit()
        assert (await worker.run_cycle())["expired"] == 1
        assert (await state(factory, a)).status == "suspended"

    run(scenario)


def test_notification_dedup_and_isolation():
    async def scenario(factory):
        a, b, _, _, pid = await proposed_pair(factory)
        async with factory() as s:
            again = await notification_service.stage_notification(
                s,
                recipient_id=a,
                kind=NotificationKind.MATCH_PROPOSED,
                proposal_id=pid,
                settings=SETTINGS,
            )
            await s.commit()
        assert again is None  # deduplicated
        async with factory() as s:
            page = await notification_service.list_notifications(
                s, a, limit=20, offset=0
            )
        assert page.unread_count == 1 and len(page.items) == 1
        item = page.items[0]
        assert item.kind == "match_proposed" and item.payload.proposal_id == pid
        assert item.payload.expires_at is not None

        with pytest.raises(NotificationNotFoundError):
            async with factory() as s:
                await notification_service.mark_notification_read(s, b, item.id)
        async with factory() as s:
            first = await notification_service.mark_notification_read(s, a, item.id)
        async with factory() as s:
            second = await notification_service.mark_notification_read(s, a, item.id)
        assert first.read_at == second.read_at is not None
        async with factory() as s:
            assert (
                await notification_service.list_notifications(s, a, limit=20, offset=0)
            ).unread_count == 0

    run(scenario)
