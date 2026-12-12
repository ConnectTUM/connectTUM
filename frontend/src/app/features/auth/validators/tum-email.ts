import { Validators } from '@angular/forms';

export const tumEmailValidators = [
  Validators.required,
  Validators.email,
  Validators.maxLength(255),
  Validators.pattern(/^[^@]+@(?:my)?tum\.de$/i)
];
