import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { finalize } from 'rxjs';
import { AuthService } from '../../../../core/auth/auth.service';
import { getApiErrorCode, isNetworkError, isTimeoutError } from '../../../../core/api/api-error';

@Component({
  selector: 'app-login',
  imports: [ReactiveFormsModule, TranslocoDirective, ButtonModule, InputTextModule],
  templateUrl: './login.html',
  styleUrl: './login.scss'
})
export class Login {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly submitting = signal(false);
  protected readonly showPassword = signal(false);
  protected readonly errorKey = signal<string | null>(null);
  protected readonly form = this.fb.group({
    email: ['', [Validators.required, Validators.email, Validators.maxLength(255), Validators.pattern(/^[^@]+@(?:my)?tum\.de$/i)]],
    password: ['', Validators.required]
  });

  protected submit(): void {
    if (this.submitting()) return;

    this.errorKey.set(null);
    const email = this.form.controls.email;
    email.setValue(email.value.trim().toLowerCase());
    this.form.markAllAsTouched();
    if (this.form.invalid) return;

    this.submitting.set(true);
    this.auth.login(this.form.getRawValue()).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.submitting.set(false))
    ).subscribe({
      next: () => { void this.router.navigateByUrl('/discover/study'); },
      error: (error: unknown) => {
        const code = getApiErrorCode(error);
        this.errorKey.set(code ? `auth.errors.${code}` :
          isNetworkError(error) || isTimeoutError(error) ? 'auth.errors.connection' : 'auth.errors.unexpected');
      }
    });
  }
}
