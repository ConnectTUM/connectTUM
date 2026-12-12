from enum import StrEnum, IntEnum


class GroupType(StrEnum):
    STUDY = "study"
    LANGUAGE = "language"


class AcademicGoal(StrEnum):
    PASS = "pass"
    GOOD_GRADES = "good_grades"
    GET_HELP = "get_help"
    STUDY_AND_SOCIALIZE = "study_and_socialize"


class Weekday(IntEnum):
    MONDAY = 1
    TUESDAY = 2
    WEDNESDAY = 3
    THURSDAY = 4
    FRIDAY = 5
    SATURDAY = 6
    SUNDAY = 7
