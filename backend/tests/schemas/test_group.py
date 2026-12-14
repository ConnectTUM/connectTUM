"""Check group creation, discovery input and group response schemas.

Cover study and language variants, the type discriminator, optional metadata,
capacity and schedule boundaries, and browse defaults and invalid filters.
Schema acceptance of a language group does not imply the route can create one.
"""

from datetime import datetime, timezone
from uuid import uuid4


import pytest
from pydantic import TypeAdapter, ValidationError

from app.schemas.group import GroupBrowse, StudyGroupSearch
from app.enums.group import GroupType
from app.schemas.group import (
    GroupCreate,
    GroupResponse,
    LanguageGroupCreate,
    StudyGroupCreate,
)

STUDY_SLOT = {"weekday": 2, "start_time": "16:00", "end_time": "19:00"}


def test_valid_study_group():
    group = StudyGroupCreate(
        weekday=STUDY_SLOT["weekday"],
        start_time=STUDY_SLOT["start_time"],
        end_time=STUDY_SLOT["end_time"],
        type=GroupType.STUDY,
        description="Preparing for the exam",
        max_members=5,
        course_code="IN0001",
        course_name="Introduction to Computer Science",
        study_objectives=["exam_preparation"],
        academic_ambition="high_achievement",
        collaboration_preference="peer_collaboration",
        meeting_format="online",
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
            weekday=STUDY_SLOT["weekday"],
            start_time=STUDY_SLOT["start_time"],
            end_time=STUDY_SLOT["end_time"],
            type=GroupType.STUDY,
            max_members=5,
            study_objectives=["exam_preparation"],
            academic_ambition="high_achievement",
            collaboration_preference="peer_collaboration",
            meeting_format="online",
        )


@pytest.mark.parametrize("max_members", [-1, 0, 1])
def test_invalid_group_capacity(max_members):
    with pytest.raises(ValidationError):
        StudyGroupCreate(
            weekday=STUDY_SLOT["weekday"],
            start_time=STUDY_SLOT["start_time"],
            end_time=STUDY_SLOT["end_time"],
            type=GroupType.STUDY,
            max_members=max_members,
            course_name="Operating Systems",
            study_objectives=["exam_preparation"],
            academic_ambition="high_achievement",
            collaboration_preference="peer_collaboration",
            meeting_format="online",
        )


def test_study_group_optional_fields():
    group = StudyGroupCreate(
        weekday=STUDY_SLOT["weekday"],
        start_time=STUDY_SLOT["start_time"],
        end_time=STUDY_SLOT["end_time"],
        type=GroupType.STUDY,
        max_members=5,
        course_name="Operating Systems",
        study_objectives=["exam_preparation"],
        academic_ambition="high_achievement",
        collaboration_preference="peer_collaboration",
        meeting_format="online",
    )

    assert group.description is None
    assert group.course_code is None


def test_unexpected_group_attribute():
    with pytest.raises(ValidationError):
        StudyGroupCreate(
            weekday=STUDY_SLOT["weekday"],
            start_time=STUDY_SLOT["start_time"],
            end_time=STUDY_SLOT["end_time"],
            type=GroupType.STUDY,
            max_members=5,
            course_name="Operating Systems",
            study_objectives=["exam_preparation"],
            academic_ambition="high_achievement",
            collaboration_preference="peer_collaboration",
            meeting_format="online",
            status="open",
        )


def test_group_create_study():
    adapter = TypeAdapter(GroupCreate)

    group = adapter.validate_python(
        {
            "type": "study",
            "max_members": 5,
            "course_name": "Operating Systems",
            "study_objectives": ["exam_preparation"],
            "academic_ambition": "high_achievement",
            "collaboration_preference": "peer_collaboration",
            "meeting_format": "online",
            **STUDY_SLOT,
        }
    )

    assert isinstance(group, StudyGroupCreate)


def test_group_create_language():
    adapter = TypeAdapter(GroupCreate)

    group = adapter.validate_python(
        {
            "type": "language",
            "max_members": 5,
            "language": "German",
            "offered_level": "B2",
            "desired_level": "C1",
        }
    )

    assert isinstance(group, LanguageGroupCreate)


def test_group_create_invalid_type():
    adapter = TypeAdapter(GroupCreate)

    with pytest.raises(ValidationError):
        adapter.validate_python(
            {
                "type": "invalid",
                "max_members": 5,
            }
        )


def test_group_create_missing_type():
    adapter = TypeAdapter(GroupCreate)

    with pytest.raises(ValidationError):
        adapter.validate_python(
            {
                "max_members": 5,
                "course_name": "Operating Systems",
                "study_objectives": ["exam_preparation"],
                "academic_ambition": "high_achievement",
                "collaboration_preference": "peer_collaboration",
                "meeting_format": "online",
            }
        )


def test_group_response():
    group_id = uuid4()
    now = datetime.now(timezone.utc)

    group = GroupResponse(
        id=group_id,
        type=GroupType.STUDY,
        max_members=5,
        course_name="Operating Systems",
        study_objectives=["exam_preparation"],
        academic_ambition="high_achievement",
        collaboration_preference="peer_collaboration",
        meeting_format="online",
        created_at=now,
        updated_at=now,
    )

    assert group.id == group_id
    assert group.type == GroupType.STUDY
    assert group.language is None
    assert group.created_at == now


def test_study_group_rejects_unknown_objective():
    with pytest.raises(ValidationError):
        StudyGroupCreate(
            type=GroupType.STUDY,
            max_members=5,
            course_name="OS",
            study_objectives=["Exam preparation"],
            academic_ambition="balanced",
            collaboration_preference="peer_collaboration",
            meeting_format="online",
            **STUDY_SLOT,
        )


# Zero-length and reversed ranges both violate the positive-duration contract.
@pytest.mark.parametrize("start,end", [("19:00", "17:00"), ("17:00", "17:00")])
def test_study_group_rejects_bad_time_order(start, end):
    with pytest.raises(ValidationError):
        StudyGroupCreate(
            type=GroupType.STUDY,
            max_members=5,
            course_name="OS",
            study_objectives=["exam_preparation"],
            academic_ambition="high_achievement",
            collaboration_preference="peer_collaboration",
            meeting_format="online",
            weekday=2,
            start_time=start,
            end_time=end,
        )


@pytest.mark.parametrize("weekday", [0, 8])
def test_search_rejects_bad_weekday(weekday):
    with pytest.raises(ValidationError) as exc:
        StudyGroupSearch(
            course="OS",
            study_objectives=["exam_preparation"],
            academic_ambition="high_achievement",
            collaboration_preference="peer_collaboration",
            meeting_format="online",
            weekday=weekday,
            available_from="17:00",
            available_until="19:00",
        )
    assert exc.value.errors()[0]["loc"] == ("weekday",)


def test_browse_defaults():
    params = GroupBrowse()
    assert params.type == GroupType.STUDY
    assert params.limit == 20
    assert params.offset == 0
    assert params.course is None


# Cover individual filter bounds and the requirement for a complete
# availability pair.
@pytest.mark.parametrize(
    "params",
    [
        {"type": "language"},
        {"course": "   "},
        {"course": "x" * 151},
        {"academic_ambition": "unknown"},
        {"weekday": 8},
        {"limit": 0},
        {"limit": 101},
        {"offset": -1},
        {"offset": 2147483648},
        {"available_from": "17:00"},
        {"available_until": "19:00"},
        {"available_from": "19:00", "available_until": "17:00"},
        {"available_from": "17:00", "available_until": "17:00"},
        {"available_from": "17:00Z", "available_until": "19:00Z"},
        {"unknown": "value"},
    ],
)
def test_browse_rejects_invalid_params(params):
    with pytest.raises(ValidationError):
        GroupBrowse(**params)
