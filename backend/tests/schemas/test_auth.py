import pytest
from pydantic import ValidationError

from app.schemas.auth import (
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
