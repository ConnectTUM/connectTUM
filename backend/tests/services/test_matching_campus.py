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
