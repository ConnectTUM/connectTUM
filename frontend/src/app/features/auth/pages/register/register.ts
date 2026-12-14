import { resolveReturnUrl } from '../../../../core/auth/return-url';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { tumEmailValidators } from '../../validators/tum-email';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { finalize } from 'rxjs';
import { AuthApiService } from '../../../../core/auth/auth-api.service';
import { getApiErrorCode, isNetworkError, isTimeoutError } from '../../../../core/api/api-error';

/**
 * Collects signup details and advances to email verification on acknowledgement.
 * Registration calls AuthApiService directly and leaves session establishment
 * to a later verification or login. The backend returns the same HTTP 202 for
 * a new pending signup, an existing local account or pending row, and a
 * provider reply with an empty identities list. The acknowledgement leaves code
 * delivery and the state of any pending registration unconfirmed. Provider
 * rejections and other request failures can still reach the page as errors.
 */
@Component({
  selector: 'app-register',
  imports: [ReactiveFormsModule, TranslocoDirective, ButtonModule, InputTextModule, RouterLink],
  templateUrl: './register.html',
  styleUrl: './register.scss'
})
export class Register {
  private readonly api = inject(AuthApiService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  /** Carries an allowlisted destination to verification and the link back to login. */
  protected get returnUrl(): string | null {
    const value = this.route.snapshot.queryParamMap.get('returnUrl');
    return value === null ? null : resolveReturnUrl(value);
  }
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);
  /** Prevents duplicate signup submissions and drives read-only inputs and loading feedback. */
  protected readonly submitting = signal(false);
  protected readonly showPassword = signal(false);
  protected readonly showConfirmation = signal(false);
  protected readonly errorKey = signal<string | null>(null);
  /**
   * Requires both names, a TUM email, a password and a confirmation. Names
   * are limited to 100 characters. The password needs at least eight JavaScript
   * string code units, a Unicode letter and a Unicode decimal digit.
   * The backend independently validates the request with EmailStr, Python
   * string lengths and character predicates. The provider can also reject signup.
   */
  protected readonly form = this.fb.group({
    first_name: ['', [Validators.required, Validators.maxLength(100)]],
    last_name: ['', [Validators.required, Validators.maxLength(100)]],
    email: ['', tumEmailValidators],
    password: ['', [Validators.required, Validators.minLength(8), Validators.pattern(/^(?=[\s\S]*\p{L})(?=[\s\S]*\p{Nd})[\s\S]+$/u)]],
    confirmation: ['', Validators.required]
  });

  /** Normalizes and validates signup input before sending the four request fields. */
  protected submit(): void {
    if (this.submitting()) return;
    this.errorKey.set(null);
    const controls = this.form.controls;
    // Trimming before validation rejects whitespace-only names. Both password
    // entries keep their exact text for the equality check and request.
    controls.first_name.setValue(controls.first_name.value.trim());
    controls.last_name.setValue(controls.last_name.value.trim());
    controls.email.setValue(controls.email.value.trim().toLowerCase());
    this.form.markAllAsTouched();
    // Confirmation is checked here and displayed by the template as a field
    // error. The API receives only the name, address and password fields.
    const { confirmation, ...payload } = this.form.getRawValue();
    if (this.form.invalid || confirmation !== payload.password) return;
    this.submitting.set(true);
    // The page stops observing on destruction. Finalization clears the
    // submission lock on completion, error or teardown.
    this.api.register(payload).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.submitting.set(false))
    ).subscribe({
      // Each acknowledgement uses the same navigation. The query string
      // carries returnUrl. History state carries the normalized email prefill.
      next: () => { void this.router.navigateByUrl(this.router.createUrlTree(['/verify-email'], { queryParams: { returnUrl: this.returnUrl } }), { state: { email: payload.email } }); },
      // Translate recognized errors and classify the remaining failures as
      // connection or unexpected errors. A later submit can retry.
      error: (error: unknown) => { const code = getApiErrorCode(error);
        this.errorKey.set(code ? `auth.errors.${code}` :
          isNetworkError(error) || isTimeoutError(error) ? 'auth.errors.connection' : 'auth.errors.unexpected'); }
    });
  }
}
