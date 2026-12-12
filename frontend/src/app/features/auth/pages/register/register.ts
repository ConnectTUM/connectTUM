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
  protected get returnUrl(): string | null {
    const value = this.route.snapshot.queryParamMap.get('returnUrl');
    return value === null ? null : resolveReturnUrl(value);
  }
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly submitting = signal(false);
  protected readonly showPassword = signal(false);
  protected readonly showConfirmation = signal(false);
  protected readonly errorKey = signal<string | null>(null);
  protected readonly form = this.fb.group({
    first_name: ['', [Validators.required, Validators.maxLength(100)]],
    last_name: ['', [Validators.required, Validators.maxLength(100)]],
    email: ['', tumEmailValidators],
    password: ['', [Validators.required, Validators.minLength(8), Validators.pattern(/^(?=[\s\S]*\p{L})(?=[\s\S]*\p{Nd})[\s\S]+$/u)]],
    confirmation: ['', Validators.required]
  });

  protected submit(): void {
    if (this.submitting()) return;
    this.errorKey.set(null);
    const controls = this.form.controls;
    controls.first_name.setValue(controls.first_name.value.trim());
    controls.last_name.setValue(controls.last_name.value.trim());
    controls.email.setValue(controls.email.value.trim().toLowerCase());
    this.form.markAllAsTouched();
    const { confirmation, ...payload } = this.form.getRawValue();
    if (this.form.invalid || confirmation !== payload.password) return;
    this.submitting.set(true);
    this.api.register(payload).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.submitting.set(false))
    ).subscribe({
      next: () => { void this.router.navigateByUrl(this.router.createUrlTree(['/verify-email'], { queryParams: { returnUrl: this.returnUrl } }), { state: { email: payload.email } }); },
      error: (error: unknown) => { const code = getApiErrorCode(error);
        this.errorKey.set(code ? `auth.errors.${code}` :
          isNetworkError(error) || isTimeoutError(error) ? 'auth.errors.connection' : 'auth.errors.unexpected'); }
    });
  }
}
