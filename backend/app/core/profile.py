"""Share profile completeness rules between access checks and API responses."""

from typing import Protocol


class ProfileFields(Protocol):
    """Read-only attribute contract for the fields used to assess completeness."""

    @property
    def first_name(self) -> str: ...

    @property
    def last_name(self) -> str: ...

    @property
    def degree_program(self) -> str | None: ...

    @property
    def degree_level(self) -> str | None: ...

    @property
    def semester(self) -> int | None: ...

    @property
    def native_language(self) -> str | None: ...


def is_profile_complete(profile: ProfileFields) -> bool:
    """Evaluate the current name, academic and language fields.

    The application computes this on demand. The database permits nulls for
    the academic fields and native language. It has no semester range or
    nonblank text checks. Biography, learning languages and academic goals
    are optional for onboarding.

    Args:
        profile: An ORM profile or a validated response exposing the same
            required fields. Access checks use the ORM values and the
            serialized flag uses the response model's validated values.

    Returns:
        True when both names, degree program, degree level and native
        language are nonblank strings after checking surrounding whitespace,
        and semester is a built-in integer from 1 through 20. The check
        leaves values as supplied and excludes booleans. PATCH input
        validation can coerce values to integers before persistence.
    """
    required_text = (
        profile.first_name,
        profile.last_name,
        profile.degree_program,
        profile.degree_level,
        profile.native_language,
    )

    return (
        all(isinstance(value, str) and bool(value.strip()) for value in required_text)
        and type(profile.semester) is int
        and 1 <= profile.semester <= 20
    )
