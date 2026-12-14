"""Check service-level normalization of campus labels into ordered slugs.

Case, whitespace and duplicate detection after canonicalization matter when
comparing stored preferences. These pure functions do not query a campus
catalog or persist preferences.
"""

import pytest

from app.services.matching.campus import (
    CampusValidationError,
    normalize_campus,
    normalize_campuses,
)


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("Garching", "garching"),
        ("  MUNICH ", "munich"),
        ("Garching   Forschungszentrum", "garching-forschungszentrum"),
    ],
)
def test_normalize_campus(raw, expected):
    assert normalize_campus(raw) == expected


def test_normalize_campuses_sorts():
    assert normalize_campuses(["Munich", "garching"]) == ["garching", "munich"]


# Cover duplicate values after normalization, the reserved other label even
# with alternate casing, and excessive length.
@pytest.mark.parametrize(
    "values",
    [
        ["Garching", "garching "],
        ["other"],
        ["  Other "],
        ["x" * 51],
    ],
)
def test_invalid_campuses(values):
    with pytest.raises(CampusValidationError):
        normalize_campuses(values)
