"""every campus is normalized , duplicates are rejected *after* normalization, and the generic ``other`` value is refused because two "other" locations are not a shared place."""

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
    pass


def normalize_campus(value: str) -> str:
    """NFKC, case-fold, trim and turn inner whitespace runs into one hyphen.
    NFKC normalization ensures that visually identical characters are treated the same, e.g. ``"Straubing"`` and ``"Straubíng"``.
        ``"  Garching "`` -> ``"garching"``; ``"Garching  Forschungszentrum"`` ->
        ``"garching-forschungszentrum"``.
    """
    folded = unicodedata.normalize("NFKC", value).casefold().strip()
    return _WHITESPACE.sub("-", folded)


def normalize_campuses(values: Iterable[str]) -> list[str]:
    """Normalize, validate and sort campuses for persistence and comparison."""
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
