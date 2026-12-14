import { resolveReturnUrl } from '../../../../core/auth/return-url';
import { Component, DestroyRef, DOCUMENT, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { tumEmailValidators } from '../../validators/tum-email';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { finalize } from 'rxjs';
import { AuthApiService } from '../../../../core/auth/auth-api.service';
import { AuthService } from '../../../../core/auth/auth.service';
import { getApiErrorCode, isNetworkError, isTimeoutError } from '../../../../core/api/api-error';

/**
 * Accepts an editable TUM email and signup code. The optional email prefill
 * is a convenience from login or registration. Direct visits can enter an
 * address manually. The backend determines whether the address has a usable
 * pending registration and whether the code is valid.
 */
@Component({
  selector: 'app-verify-email',
  imports: [ReactiveFormsModule, TranslocoDirective, ButtonModule, InputTextModule, RouterLink],
  templateUrl: './verify-email.html',
  styleUrl: './verify-email.scss'
})
export class VerifyEmail {
  private readonly api = inject(AuthApiService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  /** Reads the optional return destination independently of the email prefill. */
  protected get returnUrl(): string | null {
    const value = this.route.snapshot.queryParamMap.get('returnUrl');
    return value === null ? null : resolveReturnUrl(value);
  }
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly document = inject(DOCUMENT);
  /** Shared lock for verification and resend. Either request makes the inputs read-only. */
  protected readonly submitting = signal(false);
  /** Remaining seconds before this page allows another resend. */
  protected readonly cooldown = signal(0);
  /** Shows the conditional delivery notice after a resend acknowledgement. */
  protected readonly resent = signal(false);
  protected readonly errorKey = signal<string | null>(null);
  /** Keeps the six ASCII digits as text so a leading zero survives submission. */
  protected readonly form = this.fb.group({
    email: ['', tumEmailValidators],
    code: ['', [Validators.required, Validators.pattern(/^[0-9]{6}$/)]]
  });
  private timer: ReturnType<typeof setInterval> | undefined;

  /**
   * Prefills from Angular navigation state or the browser's current history
   * entry. Destruction clears any active resend interval.
   */
  constructor() {
    const email: unknown = this.router.currentNavigation()?.extras.state?.['email'] ??
      this.document.defaultView?.history.state?.email;
    if (typeof email === 'string') this.form.controls.email.setValue(email);
    this.destroyRef.onDestroy(() => clearInterval(this.timer));
  }

  /** Applies the same address normalization and touched feedback to both actions. */
  private normalizeEmail(): string {
    const email = this.form.controls.email;
    email.setValue(email.value.trim().toLowerCase());
    email.markAsTouched();
    return email.value;
  }

  /**
   * Submits verification through AuthService. After the backend finalizes
   * signup and the service accepts the resulting session, the page resumes
   * the allowed destination or study discovery. Target guards can send the
   * new account through onboarding first.
   */
  protected submit(): void {
    if (this.submitting()) return;
    this.errorKey.set(null);
    this.resent.set(false);
    this.normalizeEmail();
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    this.submitting.set(true);
    // Teardown removes page callbacks and clears the lock. AuthService can
    // finish a started attempt even after the page stops observing it.
    this.auth.verifyEmail(this.form.getRawValue()).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.submitting.set(false))
    ).subscribe({
      next: () => { void this.router.navigateByUrl(resolveReturnUrl(this.returnUrl)); },
      // The backend uses INVALID_VERIFICATION_CODE for missing or expired
      // pending context and recognized code rejections. Display its shared
      // invalid-or-expired message, with connection and unexpected fallbacks.
      error: (error: unknown) => { const code = getApiErrorCode(error);
        this.errorKey.set(code ? `auth.errors.${code}` :
          isNetworkError(error) || isTimeoutError(error) ? 'auth.errors.connection' : 'auth.errors.unexpected'); }
    });
  }

  /**
   * Requests a code using only the normalized email. Resend can renew an
   * expired pending registration. The same HTTP 202 also covers an address
   * with no pending row, so the template phrases delivery conditionally.
   */
  protected resend(): void {
    if (this.submitting() || this.cooldown() > 0) return;
    this.errorKey.set(null);
    this.resent.set(false);
    const email = this.normalizeEmail();
    if (this.form.controls.email.invalid) return;
    this.submitting.set(true);
    // Release the shared request lock on completion, failure or page teardown.
    this.api.resendCode({ email }).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.submitting.set(false))
    ).subscribe({
      next: () => {
        this.resent.set(true);
        // Start a local 60-second resend delay after acknowledgement. It
        // measures wall-clock time so delayed ticks can catch up. Verification
        // remains available during the countdown. Code expiry is server-managed.
        const deadline = Date.now() + 60_000;
        this.cooldown.set(60);
        this.timer = setInterval(() => {
          this.cooldown.set(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
          if (this.cooldown() === 0) clearInterval(this.timer);
        }, 1000);
      },
      // A failure only updates feedback. It starts no local cooldown,
      // including when the server reports a rate limit.
      error: (error: unknown) => { const code = getApiErrorCode(error);
        this.errorKey.set(code ? `auth.errors.${code}` :
          isNetworkError(error) || isTimeoutError(error) ? 'auth.errors.connection' : 'auth.errors.unexpected'); }
    });
  }
}
