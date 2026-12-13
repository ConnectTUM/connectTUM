from enum import StrEnum


class StudyObjective(StrEnum):
    EXAM_PREPARATION = "exam_preparation"
    LECTURE_REVIEW = "lecture_review"
    EXERCISE_SOLVING = "exercise_solving"
    ASSIGNMENT_COLLABORATION = "assignment_collaboration"
    PROJECT_COLLABORATION = "project_collaboration"
    CONCEPTUAL_UNDERSTANDING = "conceptual_understanding"


class AcademicAmbition(StrEnum):
    PASS_ORIENTED = "pass_oriented"
    BALANCED = "balanced"
    HIGH_ACHIEVEMENT = "high_achievement"


class CollaborationPreference(StrEnum):
    PEER_COLLABORATION = "peer_collaboration"
    SEEKING_SUPPORT = "seeking_support"
    OFFERING_SUPPORT = "offering_support"


class MeetingFormat(StrEnum):
    IN_PERSON = "in_person"
    ONLINE = "online"
    HYBRID = "hybrid"
