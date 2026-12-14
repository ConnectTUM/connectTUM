"""Study preferences used by group discovery and partner matching.

Schemas validate these stable codes. The ORM stores strings or arrays of
strings. The study-group check also constrains meeting format and campus.
"""

from enum import StrEnum


# Groups and requests may list several objectives. A matching pair needs a
# shared objective, and the strength of the overlap is used in ranking.
class StudyObjective(StrEnum):
    # Prepare for a course exam.
    EXAM_PREPARATION = "exam_preparation"
    # Review lecture material.
    LECTURE_REVIEW = "lecture_review"
    # Work through practice exercises.
    EXERCISE_SOLVING = "exercise_solving"
    # Work together on assignments.
    ASSIGNMENT_COLLABORATION = "assignment_collaboration"
    # Work together on project tasks.
    PROJECT_COLLABORATION = "project_collaboration"
    # Develop a deeper understanding of course concepts.
    CONCEPTUAL_UNDERSTANDING = "conceptual_understanding"


# Matching scores distance on a three-level scale. A proposed group keeps a
# shared ambition or uses balanced when the participants differ.
class AcademicAmbition(StrEnum):
    # Focus on passing the course.
    PASS_ORIENTED = "pass_oriented"
    # Intermediate level of ambition.
    BALANCED = "balanced"
    # Aim for a high level of achievement.
    HIGH_ACHIEVEMENT = "high_achievement"


# Matching ranks pairs by how their preferred roles fit together. A proposal
# keeps a shared preference or uses peer collaboration when they differ.
class CollaborationPreference(StrEnum):
    # Work together as peers.
    PEER_COLLABORATION = "peer_collaboration"
    # Prefer to receive study support.
    SEEKING_SUPPORT = "seeking_support"
    # Prefer to provide study support.
    OFFERING_SUPPORT = "offering_support"


# Groups store one selected format. Matching requests list acceptable
# formats, and a proposal requires a shared format. Physical formats also
# require a shared campus.
class MeetingFormat(StrEnum):
    # Meet on site at a campus.
    IN_PERSON = "in_person"
    # Meet remotely without a campus.
    ONLINE = "online"
    # Combine remote and on-site participation. This is a distinct format
    # with a campus, matched through explicit hybrid preference.
    HYBRID = "hybrid"
