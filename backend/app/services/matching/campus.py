"""Derive comparable campus identifiers for partner matching.

The lifecycle normalizes campus text before comparing or saving preferences.
Physical meetings require an exact shared identifier. The canonical names
receive priority during selection, but custom locations are valid too.
"""

import re
import unicodedata
from collections.abc import Iterable

CANONICAL_CAMPUSES: tuple[str, ...] = (
    "munich",
    "garching",
    "weihenstephan",
    "straubing",
    "heilbronn",
)
RESERVED_CAMPUSES = frozenset({"other"})
MAX_CAMPUS_LENGTH = 50

_WHITESPACE = re.compile(r"\s+")


class CampusValidationError(ValueError):
    """Signal a campus list error that the lifecycle maps to request validation."""

    pass


def normalize_campus(value: str) -> str:
    """Build a comparison key without checking its validity.

    Apply Unicode NFKC normalization, case folding and trimming in that order.
    Replace each remaining whitespace run with one hyphen. For example,
    "Garching  Forschungszentrum" becomes "garching-forschungszentrum".
    Accents remain significant, so "Straubíng" and "Straubing" differ.
    """
    folded = unicodedata.normalize("NFKC", value).casefold().strip()
    return _WHITESPACE.sub("-", folded)


def normalize_campuses(values: Iterable[str]) -> list[str]:
    """Validate normalized identifiers and return them in lexical order.

    An empty iterable yields an empty list. The request schema separately
    requires campuses exactly when at least one physical format is accepted.

    Raises:
        CampusValidationError: If a normalized key is empty, exceeds 50
            characters, duplicates another key or equals the reserved "other".
            That generic label cannot establish a shared location.
    """
    seen: set[str] = set()
    for raw in values:
        campus = normalize_campus(raw)
        if not campus:
            raise CampusValidationError("campus must not be empty")
        if len(campus) > MAX_CAMPUS_LENGTH:
            raise CampusValidationError("campus must not exceed 50 characters")
        if campus in RESERVED_CAMPUSES:
            raise CampusValidationError(
                "a generic 'other' campus cannot be used as a shared location"
            )
        if campus in seen:
            raise CampusValidationError("campuses must be unique after normalization")
        seen.add(campus)
    return sorted(seen)
