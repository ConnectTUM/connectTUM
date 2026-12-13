from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.group import Group
from app.models.group_member import GroupMember
from app.schemas.group import GroupResponse


async def list_my_groups(
    session: AsyncSession, user_id: UUID, *, limit: int, offset: int
) -> list[GroupResponse]:
    member_count = (
        select(func.count(GroupMember.id))
        .where(GroupMember.group_id == Group.id)
        .correlate(Group)
        .scalar_subquery()
    )
    rows = (
        await session.execute(
            select(Group, member_count.label("member_count"))
            .join(GroupMember, GroupMember.group_id == Group.id)
            .where(GroupMember.user_id == user_id)
            .order_by(Group.created_at.desc(), Group.id.asc())
            .limit(limit)
            .offset(offset)
        )
    ).all()
    return [
        GroupResponse.model_validate(group).model_copy(
            update={"member_count": count, "is_member": True}
        )
        for group, count in rows
    ]
