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
  protected get returnUrl(): string | null {
    const value = this.route.snapshot.queryParamMap.get('returnUrl');
    return value === null ? null : resolveReturnUrl(value);
  }
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly document = inject(DOCUMENT);
  protected readonly submitting = signal(false);
  protected readonly cooldown = signal(0);
  protected readonly resent = signal(false);
  protected readonly errorKey = signal<string | null>(null);
  protected readonly form = this.fb.group({
    email: ['', tumEmailValidators],
    code: ['', [Validators.required, Validators.pattern(/^[0-9]{6}$/)]]
  });
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor() {
    const email: unknown = this.router.currentNavigation()?.extras.state?.['email'] ??
      this.document.defaultView?.history.state?.email;
    if (typeof email === 'string') this.form.controls.email.setValue(email);
    this.destroyRef.onDestroy(() => clearInterval(this.timer));
  }

  private normalizeEmail(): string {
    const email = this.form.controls.email;
    email.setValue(email.value.trim().toLowerCase());
    email.markAsTouched();
    return email.value;
  }

  protected submit(): void {
    if (this.submitting()) return;
    this.errorKey.set(null);
    this.resent.set(false);
    this.normalizeEmail();
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    this.submitting.set(true);
    this.auth.verifyEmail(this.form.getRawValue()).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.submitting.set(false))
    ).subscribe({
      next: () => { void this.router.navigateByUrl(resolveReturnUrl(this.returnUrl)); },
      error: (error: unknown) => { const code = getApiErrorCode(error);
        this.errorKey.set(code ? `auth.errors.${code}` :
          isNetworkError(error) || isTimeoutError(error) ? 'auth.errors.connection' : 'auth.errors.unexpected'); }
    });
  }

  protected resend(): void {
    if (this.submitting() || this.cooldown() > 0) return;
    this.errorKey.set(null);
    this.resent.set(false);
    const email = this.normalizeEmail();
    if (this.form.controls.email.invalid) return;
    this.submitting.set(true);
    this.api.resendCode({ email }).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.submitting.set(false))
    ).subscribe({
      next: () => {
        this.resent.set(true);
        const deadline = Date.now() + 60_000;
        this.cooldown.set(60);
        this.timer = setInterval(() => {
          this.cooldown.set(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
          if (this.cooldown() === 0) clearInterval(this.timer);
        }, 1000);
      },
      error: (error: unknown) => { const code = getApiErrorCode(error);
        this.errorKey.set(code ? `auth.errors.${code}` :
          isNetworkError(error) || isTimeoutError(error) ? 'auth.errors.connection' : 'auth.errors.unexpected'); }
    });
  }
}
