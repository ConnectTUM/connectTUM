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
import { AuthService } from '../../../../core/auth/auth.service';
import { getApiErrorCode, isNetworkError, isTimeoutError } from '../../../../core/api/api-error';

/**
 * Collects TUM credentials and starts interactive sign-in through AuthService.
 * The service emits after accepting the session and resolving the current user.
 * Destination guards then apply onboarding and role requirements. Restoration
 * and recovery are shared session concerns. If authentication returns while
 * this guest route is active, the root can also resume its return destination.
 * The backend can finalize an eligible pending registration during sign-in
 * when upstream confirmation succeeded before the local account was created.
 */
@Component({
  selector: 'app-login',
  imports: [ReactiveFormsModule, TranslocoDirective, ButtonModule, InputTextModule, RouterLink],
  templateUrl: './login.html',
  styleUrl: './login.scss'
})
export class Login {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  /** Carries an allowlisted destination through the signup and verification links. */
  protected get returnUrl(): string | null {
    const value = this.route.snapshot.queryParamMap.get('returnUrl');
    return value === null ? null : resolveReturnUrl(value);
  }
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  /** Locks submission and drives the read-only inputs, disabled button and loading label. */
  protected readonly submitting = signal(false);
  protected readonly showPassword = signal(false);
  protected readonly errorKey = signal<string | null>(null);
  /** Non-nullable credentials with a required TUM address and a required password. */
  protected readonly form = this.fb.group({
    email: ['', tumEmailValidators],
    password: ['', Validators.required]
  });

  /** Validates credentials and runs one sign-in attempt at a time for this page. */
  protected submit(): void {
    if (this.submitting()) return;

    this.errorKey.set(null);
    const email = this.form.controls.email;
    // Validate the normalized address and expose local errors on a submit attempt.
    // Password whitespace is part of the credential and is sent verbatim.
    email.setValue(email.value.trim().toLowerCase());
    this.form.markAllAsTouched();
    if (this.form.invalid) return;

    this.submitting.set(true);
    // Destruction detaches page callbacks. AuthService can finish an already
    // started attempt. Finalization releases the UI lock on completion, error
    // or teardown.
    this.auth.login(this.form.getRawValue()).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.submitting.set(false))
    ).subscribe({
      // Resolve an absent destination to study discovery and let the target guards run.
      next: () => { void this.router.navigateByUrl(resolveReturnUrl(this.returnUrl)); },
      error: (error: unknown) => {
        // The template offers a contextual verification link for
        // ACCOUNT_VERIFICATION_REQUIRED. Failures without a recognized API
        // code use connection or generic feedback.
        const code = getApiErrorCode(error);
        this.errorKey.set(code ? `auth.errors.${code}` :
          isNetworkError(error) || isTimeoutError(error) ? 'auth.errors.connection' : 'auth.errors.unexpected');
      }
    });
  }
}
