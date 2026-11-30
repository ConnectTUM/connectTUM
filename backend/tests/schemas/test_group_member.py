from datetime import datetime, timezone
from uuid import uuid4

from app.schemas.group_member import GroupMemberResponse


def test_group_member_response():
    member_id = uuid4()
    group_id = uuid4()
    user_id = uuid4()
    now = datetime.now(timezone.utc)

    member = GroupMemberResponse(
        id=member_id,
        group_id=group_id,
        user_id=user_id,
        joined_at=now,
    )

    assert member.id == member_id
    assert member.group_id == group_id
    assert member.user_id == user_id
    assert member.joined_at == now
