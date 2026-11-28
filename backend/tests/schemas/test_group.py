import pytest

from pydantic import TypeAdapter, ValidationError

from app.enums.group import GroupType
from app.schemas.group import (
    GroupCreate,
    StudyGroupCreate,
    LanguageGroupCreate,
)

from datetime import datetime, timezone
from uuid import uuid4
from app.schemas.group import GroupResponse

def test_valid_study_group():
    group = StudyGroupCreate(
        type=GroupType.STUDY,
        description="Preparing for the exam",
        max_members=5,
        course_code="IN0001",
        course_name="Introduction to Computer Science",
        academic_goal="Exam preparation",
    )

    assert group.type == GroupType.STUDY
    assert group.max_members == 5
    assert group.course_code == "IN0001"


def test_valid_language_group():
    group = LanguageGroupCreate(
        type=GroupType.LANGUAGE,
        description="Practising German",
        max_members=4,
        language="German",
        offered_level="B2",
        desired_level="C1",
    )

    assert group.type == GroupType.LANGUAGE
    assert group.language == "German"
    assert group.max_members == 4


def test_study_group_missing_course_name():
    with pytest.raises(ValidationError):
        StudyGroupCreate(
            type=GroupType.STUDY,
            max_members=5,
            academic_goal="Exam preparation",
        )


@pytest.mark.parametrize("max_members", [-1, 0, 1])
def test_invalid_group_capacity(max_members):
    with pytest.raises(ValidationError):
        StudyGroupCreate(
            type=GroupType.STUDY,
            max_members=max_members,
            course_name="Operating Systems",
            academic_goal="Exam preparation",
        )


def test_study_group_optional_fields():
    group = StudyGroupCreate(
        type=GroupType.STUDY,
        max_members=5,
        course_name="Operating Systems",
        academic_goal="Exam preparation",
    )

    assert group.description is None
    assert group.course_code is None


def test_unexpected_group_attribute():
    with pytest.raises(ValidationError):
        StudyGroupCreate(
            type=GroupType.STUDY,
            max_members=5,
            course_name="Operating Systems",
            academic_goal="Exam preparation",
            status="open",
        )


def test_group_create_study():
    adapter = TypeAdapter(GroupCreate)

    group = adapter.validate_python({
        "type": "study",
        "max_members": 5,
        "course_name": "Operating Systems",
        "academic_goal": "Exam preparation",
    })

    assert isinstance(group, StudyGroupCreate)


def test_group_create_language():
    adapter = TypeAdapter(GroupCreate)

    group = adapter.validate_python({
        "type": "language",
        "max_members": 5,
        "language": "German",
        "offered_level": "B2",
        "desired_level": "C1",
    })

    assert isinstance(group, LanguageGroupCreate)


def test_group_create_invalid_type():
    adapter = TypeAdapter(GroupCreate)

    with pytest.raises(ValidationError):
        adapter.validate_python({
            "type": "invalid",
            "max_members": 5,
        })


def test_group_create_missing_type():
    adapter = TypeAdapter(GroupCreate)

    with pytest.raises(ValidationError):
        adapter.validate_python({
            "max_members": 5,
            "course_name": "Operating Systems",
            "academic_goal": "Exam preparation",
        })


def test_group_response():
    group_id = uuid4()
    now = datetime.now(timezone.utc)

    group = GroupResponse(
        id=group_id,
        type=GroupType.STUDY,
        max_members=5,
        course_name="Operating Systems",
        academic_goal="Exam preparation",
        created_at=now,
        updated_at=now,
    )

    assert group.id == group_id
    assert group.type == GroupType.STUDY
    assert group.language is None
    assert group.created_at == now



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




