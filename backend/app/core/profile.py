from typing import Protocol


class ProfileFields(Protocol):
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
