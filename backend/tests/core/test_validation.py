"""Check safe client-facing diagnostics for auth request validation.

Synthetic errors exercise allowed types and body paths, fallback messages and
locations, removal of request-derived data, and preservation of order and
multiplicity. Path cases pin the auth namespace. HTTP wiring is checked in
backend/tests/core/test_exceptions.py and backend/tests/api/test_auth.py.
"""

from copy import deepcopy

import pytest

from app.core.validation import (
    is_auth_api_path,
    sanitize_auth_validation_errors,
    sanitize_validation_error_location,
    sanitize_validation_error_type,
)


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/auth",
        "/api/v1/auth/",
        "/api/v1/auth/register",
        "/api/v1/auth/login",
        "/api/v1/auth/verify-email",
        "/api/v1/auth/resend-code",
        "/api/v1/auth/refresh",
        "/api/v1/auth/logout",
        "/api/v1/auth/me",
        "/api/v1/auth/nonexistent",
    ],
)
def test_is_auth_api_path_accepts_auth_paths(path):
    assert is_auth_api_path(path) is True


@pytest.mark.parametrize(
    "path",
    [
        "",
        "/",
        "/auth",
        "/auth/login",
        "/api/v1",
        "/api/v1/",
        "/api/v1/authentication",
        "/api/v1/authentication/login",
        "/api/v1/auth-example",
        "/api/v1/auth-example/login",
        "/api/v1/profiles/me",
        "/api/v1/groups",
        "/api/v10/auth/login",
        "/api/v1/Auth/login",
        "/api/health",
        "/docs",
    ],
)
def test_is_auth_api_path_rejects_non_auth_paths(path):
    assert is_auth_api_path(path) is False


@pytest.mark.parametrize(
    ("error_type", "expected_message"),
    [
        ("missing", "Field required"),
        ("string_type", "Value must be a string"),
        ("string_too_short", "Value is too short"),
        ("string_too_long", "Value is too long"),
        ("string_pattern_mismatch", "Value has an invalid format"),
        ("value_error", "Invalid field value"),
        ("model_attributes_type", "Invalid request body"),
        ("model_type", "Invalid request body"),
        ("json_invalid", "Invalid JSON"),
        ("extra_forbidden", "Unexpected field"),
        ("validation_error", "Invalid request value"),
    ],
)
def test_recognized_error_types_have_fixed_messages(
    error_type,
    expected_message,
):
    assert sanitize_validation_error_type(error_type) == error_type

    result = sanitize_auth_validation_errors(
        [
            {
                "type": error_type,
                "loc": ("body",),
                "msg": "Sensitive original message",
                "input": "Sensitive original input",
            }
        ]
    )

    assert result == [
        {
            "type": error_type,
            "loc": ["body"],
            "msg": expected_message,
        }
    ]


@pytest.mark.parametrize(
    "error_type",
    [
        "unknown_error",
        "SecretPassword123",
        "MISSING",
        "",
        None,
        123,
        True,
        ["missing"],
        {"type": "missing"},
    ],
)
def test_unrecognized_error_types_use_safe_fallback(error_type):
    assert sanitize_validation_error_type(error_type) == "validation_error"

    result = sanitize_auth_validation_errors(
        [
            {
                "type": error_type,
                "loc": ("body",),
                "msg": "Sensitive original message",
            }
        ]
    )

    assert result == [
        {
            "type": "validation_error",
            "loc": ["body"],
            "msg": "Invalid request value",
        }
    ]


@pytest.mark.parametrize(
    "field",
    [
        "email",
        "password",
        "first_name",
        "last_name",
        "code",
    ],
)
@pytest.mark.parametrize("location_type", [list, tuple])
def test_recognized_body_field_locations_are_preserved(
    field,
    location_type,
):
    location = location_type(["body", field])

    assert sanitize_validation_error_location(location) == [
        "body",
        field,
    ]


@pytest.mark.parametrize(
    "location",
    [
        ("body",),
        ["body"],
        ("body", 33),
        ("body", "unknown_field"),
        ("body", "SecretPassword123"),
        ("body", "password", "unexpected_key"),
        ("body", "email", 0),
        ("body", "code", "nested", "field"),
        ("body", None),
        ("body", True),
        ("body", ["password"]),
        ("body", {"field": "password"}),
        ("body", "Password"),
    ],
)
def test_unrecognized_body_locations_are_normalized(location):
    assert sanitize_validation_error_location(location) == ["body"]


@pytest.mark.parametrize(
    "location",
    [
        (),
        [],
        None,
        "",
        "body",
        "password",
        123,
        {"body": "password"},
        ("query", "email"),
        ("header", "authorization"),
        ("cookie", "connecttum_refresh_token"),
        ("path", "user_id"),
        ("unknown", "SecretPassword123"),
        (None, "password"),
        ("Body", "password"),
    ],
)
def test_non_body_or_invalid_locations_use_empty_fallback(location):
    assert sanitize_validation_error_location(location) == []


# Use synthetic input and metadata to verify the sanitizer emits only the
# client-facing error fields.
def test_sanitization_removes_sensitive_error_properties():
    errors = [
        {
            "type": "value_error",
            "loc": ("body", "password"),
            "msg": "Invalid password: SecretPassword123",
            "input": "SecretPassword123",
            "ctx": {
                "error": ValueError(
                    "Invalid password: SecretPassword123",
                ),
                "password": "SecretPassword123",
            },
            "url": "https://example.invalid/SecretPassword123",
            "unexpected_property": {
                "password": "SecretPassword123",
            },
        }
    ]

    result = sanitize_auth_validation_errors(errors)

    assert result == [
        {
            "type": "value_error",
            "loc": ["body", "password"],
            "msg": "Invalid field value",
        }
    ]

    assert "SecretPassword123" not in repr(result)


def test_sanitization_removes_sensitive_request_objects():
    errors = [
        {
            "type": "missing",
            "loc": ("body", "email"),
            "msg": "Field required",
            "input": {
                "password": "SecretPassword123",
                "code": "123456",
                "first_name": "SensitiveFirstName",
                "last_name": "SensitiveLastName",
            },
        }
    ]

    result = sanitize_auth_validation_errors(errors)

    assert result == [
        {
            "type": "missing",
            "loc": ["body", "email"],
            "msg": "Field required",
        }
    ]


def test_sanitization_does_not_expose_unknown_types_or_locations():
    errors = [
        {
            "type": "SecretErrorType",
            "loc": ("body", "SecretFieldName"),
            "msg": "SecretErrorMessage",
            "input": "SecretInput",
            "ctx": {
                "reason": "SecretContext",
            },
        }
    ]

    result = sanitize_auth_validation_errors(errors)

    assert result == [
        {
            "type": "validation_error",
            "loc": ["body"],
            "msg": "Invalid request value",
        }
    ]


def test_sanitization_handles_missing_error_properties():
    result = sanitize_auth_validation_errors([{}])

    assert result == [
        {
            "type": "validation_error",
            "loc": [],
            "msg": "Invalid request value",
        }
    ]


def test_sanitization_preserves_error_count_and_order():
    errors = [
        {
            "type": "missing",
            "loc": ("body", "email"),
        },
        {
            "type": "string_too_short",
            "loc": ("body", "password"),
        },
        {
            "type": "value_error",
            "loc": ("body", "code"),
        },
        {
            "type": "unknown_error",
            "loc": ("body", "unknown_field"),
        },
    ]

    result = sanitize_auth_validation_errors(errors)

    assert result == [
        {
            "type": "missing",
            "loc": ["body", "email"],
            "msg": "Field required",
        },
        {
            "type": "string_too_short",
            "loc": ["body", "password"],
            "msg": "Value is too short",
        },
        {
            "type": "value_error",
            "loc": ["body", "code"],
            "msg": "Invalid field value",
        },
        {
            "type": "validation_error",
            "loc": ["body"],
            "msg": "Invalid request value",
        },
    ]


def test_sanitization_does_not_mutate_original_errors():
    errors = [
        {
            "type": "value_error",
            "loc": ["body", "password"],
            "msg": "Original message",
            "input": {
                "password": "SecretPassword123",
            },
            "ctx": {
                "reason": "Original reason",
            },
        }
    ]

    original_errors = deepcopy(errors)

    result = sanitize_auth_validation_errors(errors)

    assert errors == original_errors
    assert result is not errors
    assert result[0] is not errors[0]
    assert result[0]["loc"] is not errors[0]["loc"]


# Sanitization can collapse details to the same shape. It must still return a
# separate entry for each source error.
def test_sanitization_preserves_duplicate_errors():
    errors = [
        {
            "type": "missing",
            "loc": ("body", "email"),
        },
        {
            "type": "missing",
            "loc": ("body", "email"),
        },
    ]

    result = sanitize_auth_validation_errors(errors)

    assert result == [
        {
            "type": "missing",
            "loc": ["body", "email"],
            "msg": "Field required",
        },
        {
            "type": "missing",
            "loc": ["body", "email"],
            "msg": "Field required",
        },
    ]


def test_sanitization_handles_empty_error_list():
    assert sanitize_auth_validation_errors([]) == []
