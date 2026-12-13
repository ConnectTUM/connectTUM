from typing import Any

AUTH_VALIDATION_FIELDS = frozenset(
    {
        "email",
        "password",
        "first_name",
        "last_name",
        "code",
    }
)

VALIDATION_ERROR_MESSAGES = {
    "missing": "Field required",
    "string_type": "Value must be a string",
    "string_too_short": "Value is too short",
    "string_too_long": "Value is too long",
    "string_pattern_mismatch": "Value has an invalid format",
    "value_error": "Invalid field value",
    "model_attributes_type": "Invalid request body",
    "model_type": "Invalid request body",
    "json_invalid": "Invalid JSON",
    "extra_forbidden": "Unexpected field",
    "validation_error": "Invalid request value",
}

FALLBACK_VALIDATION_ERROR_TYPE = "validation_error"


def is_auth_api_path(path: str) -> bool:
    return path == "/api/v1/auth" or path.startswith("/api/v1/auth/")


def sanitize_validation_error_type(error_type: Any) -> str:
    if isinstance(error_type, str) and error_type in VALIDATION_ERROR_MESSAGES:
        return error_type

    return FALLBACK_VALIDATION_ERROR_TYPE


def sanitize_validation_error_location(location: Any) -> list[str]:
    if not isinstance(location, (list, tuple)) or not location:
        return []

    if location[0] != "body":
        return []

    if (
        len(location) == 2
        and isinstance(location[1], str)
        and location[1] in AUTH_VALIDATION_FIELDS
    ):
        return ["body", location[1]]

    return ["body"]


def sanitize_auth_validation_errors(
    errors: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    sanitized_errors = []

    for error in errors:
        error_type = sanitize_validation_error_type(error.get("type"))

        sanitized_errors.append(
            {
                "type": error_type,
                "loc": sanitize_validation_error_location(
                    error.get("loc"),
                ),
                "msg": VALIDATION_ERROR_MESSAGES[error_type],
            }
        )

    return sanitized_errors
