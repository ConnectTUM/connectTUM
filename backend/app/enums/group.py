"""Group listing variants and the weekday convention for local schedules."""

from enum import StrEnum, IntEnum


# PostgreSQL group_type stores these values. Creation schemas also use them
# as the discriminator for their two input variants.
class GroupType(StrEnum):
    # Course-based study group supported by discovery, creation and matching.
    STUDY = "study"
    # Language exchange listing accepted by the create schema. The creation
    # route returns HTTP 501 for this variant.
    LANGUAGE = "language"


# Legacy goal vocabulary retained after the study-preferences migration
# removed groups.academic_goal. Current group and matching flows use the
# separate enums in app.enums.study.
class AcademicGoal(StrEnum):
    # Aim to pass the course.
    PASS = "pass"
    # Aim for strong grades.
    GOOD_GRADES = "good_grades"
    # Seek help with course material.
    GET_HELP = "get_help"
    # Combine studying with social interaction.
    STUDY_AND_SOCIALIZE = "study_and_socialize"


# Weekly local schedules use Monday=1 through Sunday=7 in API inputs and
# integer columns. Database checks enforce the range when a day is present.
class Weekday(IntEnum):
    MONDAY = 1
    TUESDAY = 2
    WEDNESDAY = 3
    THURSDAY = 4
    FRIDAY = 5
    SATURDAY = 6
    SUNDAY = 7
