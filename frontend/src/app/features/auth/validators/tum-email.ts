import { Validators } from '@angular/forms';

/**
 * Shared client-side email checks for login, registration and verification.
 * Requires an Angular-valid address of at most 255 characters on the exact
 * tum.de or mytum.de domain, matched case-insensitively. Callers trim and
 * lowercase before submission. The backend applies its own EmailStr and
 * domain validation to auth requests.
 */
export const tumEmailValidators = [
  Validators.required,
  Validators.email,
  Validators.maxLength(255),
  Validators.pattern(/^[^@]+@(?:my)?tum\.de$/i)
];
