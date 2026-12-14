"""Check authentication input validation and public response contracts.

Registration normalizes institutional email and names and enforces password
composition. Verification requires six ASCII digits. Session and response
models distinguish internal refresh tokens from public fields. Current-user
checks cover UUID and enum conversion, a required nullable suspension field
and JSON/schema output. Account authorization is exercised elsewhere.
"""

from datetime import datetime, timezone
from uuid import UUID

import pytest
from pydantic import ValidationError

from app.enums.user import UserRole, UserStatus
from app.schemas.auth import (
    AuthResponse,
    AuthSession,
    CurrentUserResponse,
    LoginRequest,
    RegisterRequest,
    ResendCodeRequest,
    VerifyEmailRequest,
)


@pytest.fixture
def registration_data():
    return {
        "email": "student@tum.de",
        "first_name": "Test",
        "last_name": "Student",
        "password": "TestPassword123",
    }


@pytest.mark.parametrize(
    "email",
    ["student@tum.de", "student@mytum.de"],
)
def test_register_valid_email(registration_data, email):
    registration_data["email"] = email
    request = RegisterRequest(**registration_data)
    assert request.email == email


@pytest.mark.parametrize(
    "email",
    [
        "student@gmail.com",
        "student@example.com",
        "student@tum.de.example.com",
        "student@faketum.de",
        "invalid-email",
    ],
)
def test_register_invalid_email(registration_data, email):
    registration_data["email"] = email

    with pytest.raises(ValidationError):
        RegisterRequest(**registration_data)


def test_register_normalizes_email(registration_data):
    registration_data["email"] = "STUDENT@TUM.DE"
    request = RegisterRequest(**registration_data)
    assert request.email == "student@tum.de"


@pytest.mark.parametrize("password", ["", "abc", "Test123"])
def test_register_short_password(registration_data, password):
    registration_data["password"] = password

    with pytest.raises(ValidationError):
        RegisterRequest(**registration_data)


@pytest.mark.parametrize("field", ["first_name", "last_name"])
@pytest.mark.parametrize("value", ["", "   ", "a" * 101])
def test_register_invalid_name(registration_data, field, value):
    registration_data[field] = value

    with pytest.raises(ValidationError):
        RegisterRequest(**registration_data)


@pytest.mark.parametrize(
    "field",
    ["email", "first_name", "last_name", "password"],
)
def test_register_missing_field(registration_data, field):
    del registration_data[field]

    with pytest.raises(ValidationError):
        RegisterRequest(**registration_data)


def test_register_strips_names(registration_data):
    registration_data["first_name"] = "  Test  "
    registration_data["last_name"] = "  Student  "

    request = RegisterRequest(**registration_data)

    assert request.first_name == "Test"
    assert request.last_name == "Student"


def test_verify_email_valid_code():
    request = VerifyEmailRequest(
        email="student@tum.de",
        code="123456",
    )

    assert request.code == "123456"


@pytest.mark.parametrize("code", ["", "12345", "1234567"])
def test_verify_email_invalid_code_length(code):
    with pytest.raises(ValidationError):
        VerifyEmailRequest(
            email="student@tum.de",
            code=code,
        )


def test_login_valid_request():
    request = LoginRequest(
        email="student@tum.de",
        password="TestPassword123",
    )

    assert request.email == "student@tum.de"


def test_login_non_tum_email():
    with pytest.raises(ValidationError):
        LoginRequest(
            email="student@gmail.com",
            password="TestPassword123",
        )


def test_resend_valid_request():
    request = ResendCodeRequest(email="student@tum.de")
    assert request.email == "student@tum.de"


def test_resend_non_tum_email():
    with pytest.raises(ValidationError):
        ResendCodeRequest(email="student@gmail.com")


# Use passwords missing a required letter or digit category to exercise the
# composition rule separately from minimum length.
@pytest.mark.parametrize(
    "password",
    [
        "abcdefgh",
        "12345678",
        "!@#$%^&*",
        "abcdefg!",
        "1234567!",
    ],
)
def test_registration_password_missing_required_characters(password):
    with pytest.raises(ValidationError):
        RegisterRequest(
            email="student@tum.de",
            first_name="Test",
            last_name="Student",
            password=password,
        )


@pytest.mark.parametrize(
    "password",
    [
        "abcdefg1",
        "1234567a",
        "TestPassword123",
        "Password123!",
        "Password 123",
    ],
)
def test_registration_password_valid_character_combinations(password):
    request = RegisterRequest(
        email="student@tum.de",
        first_name="Test",
        last_name="Student",
        password=password,
    )

    assert request.password == password


# Include full-length codes using Unicode digits to distinguish the ASCII
# contract from a generic numeric-character check.
@pytest.mark.parametrize(
    "code",
    [
        "abcdef",
        "12345a",
        "12 456",
        "12345!",
        "１２３４５６",
        "١٢٣٤٥٦",
        "12345\n",
    ],
)
def test_verification_code_rejects_non_ascii_digits(code):
    with pytest.raises(ValidationError):
        VerifyEmailRequest(
            email="student@tum.de",
            code=code,
        )


@pytest.mark.parametrize(
    "code",
    [
        "123456",
        "012345",
        "000000",
        "999999",
    ],
)
def test_verification_code_accepts_ascii_digits(code):
    request = VerifyEmailRequest(
        email="student@tum.de",
        code=code,
    )

    assert request.code == code


def test_email_exceeding_maximum_length():
    with pytest.raises(ValidationError):
        LoginRequest(
            email=f"{'a' * 250}@tum.de",
            password="TestPassword123",
        )


@pytest.fixture
def auth_session_data():
    return {
        "access_token": "test-access-token",
        "refresh_token": "test-refresh-token",
        "expires_in": 3600,
        "token_type": "bearer",
    }


def test_auth_session_contains_both_tokens(auth_session_data):
    session = AuthSession(**auth_session_data)

    assert session.access_token == "test-access-token"
    assert session.refresh_token == "test-refresh-token"
    assert session.expires_in == 3600
    assert session.token_type == "bearer"


def test_auth_session_serialization_preserves_both_tokens(auth_session_data):
    session = AuthSession(**auth_session_data)

    assert session.model_dump() == auth_session_data


@pytest.mark.parametrize(
    "field",
    ["access_token", "refresh_token", "expires_in"],
)
def test_auth_session_requires_mandatory_fields(auth_session_data, field):
    del auth_session_data[field]

    with pytest.raises(ValidationError):
        AuthSession(**auth_session_data)


def test_auth_session_defaults_to_bearer_token_type(auth_session_data):
    del auth_session_data["token_type"]

    session = AuthSession(**auth_session_data)

    assert session.token_type == "bearer"


def test_auth_response_does_not_require_refresh_token():
    response = AuthResponse(
        access_token="test-access-token",
        expires_in=3600,
    )

    assert response.access_token == "test-access-token"
    assert response.expires_in == 3600
    assert response.token_type == "bearer"


def test_auth_response_excludes_refresh_token(auth_session_data):
    response = AuthResponse.model_validate(auth_session_data)

    assert response.model_dump() == {
        "access_token": "test-access-token",
        "expires_in": 3600,
        "token_type": "bearer",
    }


def test_auth_response_can_be_created_from_auth_session(
    auth_session_data,
):
    session = AuthSession(**auth_session_data)

    response = AuthResponse.model_validate(
        session.model_dump(),
    )

    assert response.model_dump() == {
        "access_token": "test-access-token",
        "expires_in": 3600,
        "token_type": "bearer",
    }


def test_auth_response_schema_does_not_expose_refresh_token():
    schema = AuthResponse.model_json_schema()

    assert set(schema["properties"]) == {
        "access_token",
        "expires_in",
        "token_type",
    }


@pytest.fixture
def current_user_data():
    return {
        "id": UUID("550e8400-e29b-41d4-a716-446655440000"),
        "email": "student@tum.de",
        "role": UserRole.STUDENT,
        "status": UserStatus.ACTIVE,
        "suspended_until": None,
    }


@pytest.mark.parametrize(
    "role",
    [UserRole.STUDENT, UserRole.ADMIN],
)
def test_current_user_response_valid(current_user_data, role):
    current_user_data["role"] = role

    response = CurrentUserResponse(**current_user_data)

    assert response.id == current_user_data["id"]
    assert response.email == current_user_data["email"]
    assert response.role is role
    assert response.status is UserStatus.ACTIVE
    assert response.suspended_until is None


def test_current_user_response_converts_uuid_string(current_user_data):
    user_id = current_user_data["id"]
    current_user_data["id"] = str(user_id)

    response = CurrentUserResponse(**current_user_data)

    assert isinstance(response.id, UUID)
    assert response.id == user_id


def test_current_user_response_rejects_invalid_uuid(current_user_data):
    current_user_data["id"] = "invalid-uuid"

    with pytest.raises(ValidationError):
        CurrentUserResponse(**current_user_data)


@pytest.mark.parametrize(
    "role, expected",
    [
        ("student", UserRole.STUDENT),
        ("admin", UserRole.ADMIN),
    ],
)
def test_current_user_response_accepts_role_strings(
    current_user_data,
    role,
    expected,
):
    current_user_data["role"] = role

    response = CurrentUserResponse(**current_user_data)

    assert response.role is expected


@pytest.mark.parametrize(
    "role",
    ["", "moderator", "ADMIN"],
)
def test_current_user_response_rejects_invalid_role(
    current_user_data,
    role,
):
    current_user_data["role"] = role

    with pytest.raises(ValidationError):
        CurrentUserResponse(**current_user_data)


@pytest.mark.parametrize(
    "status, expected",
    [
        ("active", UserStatus.ACTIVE),
        ("suspended", UserStatus.SUSPENDED),
        ("banned", UserStatus.BANNED),
    ],
)
def test_current_user_response_accepts_status_values(
    current_user_data,
    status,
    expected,
):
    current_user_data["status"] = status

    response = CurrentUserResponse(**current_user_data)

    assert response.status is expected


@pytest.mark.parametrize(
    "status",
    ["", "pending", "ACTIVE"],
)
def test_current_user_response_rejects_invalid_status(
    current_user_data,
    status,
):
    current_user_data["status"] = status

    with pytest.raises(ValidationError):
        CurrentUserResponse(**current_user_data)


def test_current_user_response_accepts_null_suspended_until(
    current_user_data,
):
    response = CurrentUserResponse(**current_user_data)

    assert response.suspended_until is None


def test_current_user_response_accepts_timezone_aware_suspended_until(
    current_user_data,
):
    suspended_until = datetime(
        2030,
        1,
        1,
        12,
        0,
        tzinfo=timezone.utc,
    )

    current_user_data["status"] = UserStatus.SUSPENDED
    current_user_data["suspended_until"] = suspended_until

    response = CurrentUserResponse(**current_user_data)

    assert response.suspended_until == suspended_until
    assert response.model_dump(mode="json")["suspended_until"] == (
        "2030-01-01T12:00:00Z"
    )


def test_current_user_response_rejects_invalid_suspended_until(
    current_user_data,
):
    current_user_data["suspended_until"] = "invalid-datetime"

    with pytest.raises(ValidationError):
        CurrentUserResponse(**current_user_data)


# Test omitted fields separately from null values. The suspension timestamp key
# is mandatory even when its value is null.
@pytest.mark.parametrize(
    "field",
    [
        "id",
        "email",
        "role",
        "status",
        "suspended_until",
    ],
)
def test_current_user_response_requires_all_fields(
    current_user_data,
    field,
):
    del current_user_data[field]

    with pytest.raises(ValidationError) as exc_info:
        CurrentUserResponse(**current_user_data)

    assert exc_info.value.errors()[0]["loc"] == (field,)
    assert exc_info.value.errors()[0]["type"] == "missing"


@pytest.mark.parametrize(
    "field",
    ["id", "email", "role", "status"],
)
def test_current_user_response_rejects_null_required_values(
    current_user_data,
    field,
):
    current_user_data[field] = None

    with pytest.raises(ValidationError) as exc_info:
        CurrentUserResponse(**current_user_data)

    assert exc_info.value.errors()[0]["loc"] == (field,)


def test_current_user_response_json_serialization(current_user_data):
    response = CurrentUserResponse(**current_user_data)

    assert response.model_dump(mode="json") == {
        "id": "550e8400-e29b-41d4-a716-446655440000",
        "email": "student@tum.de",
        "role": "student",
        "status": "active",
        "suspended_until": None,
    }


def test_current_user_response_excludes_sensitive_fields(
    current_user_data,
):
    current_user_data.update(
        {
            "access_token": "test-access-token",
            "refresh_token": "test-refresh-token",
            "password": "test-password",
            "created_at": "2026-01-01T00:00:00Z",
            "updated_at": "2026-01-01T00:00:00Z",
        }
    )

    response = CurrentUserResponse.model_validate(current_user_data)

    assert response.model_dump(mode="json") == {
        "id": "550e8400-e29b-41d4-a716-446655440000",
        "email": "student@tum.de",
        "role": "student",
        "status": "active",
        "suspended_until": None,
    }


def test_current_user_response_preserves_stored_email(
    current_user_data,
):
    current_user_data["email"] = "Student@TUM.DE"

    response = CurrentUserResponse(**current_user_data)

    assert response.email == "Student@TUM.DE"


def test_current_user_response_json_schema_contract():
    schema = CurrentUserResponse.model_json_schema()

    expected_fields = {
        "id",
        "email",
        "role",
        "status",
        "suspended_until",
    }

    assert set(schema["properties"]) == expected_fields
    assert set(schema["required"]) == expected_fields
