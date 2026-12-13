import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { finalize } from 'rxjs';
import { AuthService } from '../../../../core/auth/auth.service';
import { ProfileService } from '../../../profile/data-access/profile.service';
import { ProfileError } from '../../../profile/data-access/profile-error';

@Component({
  selector: 'app-onboarding',
  imports: [ReactiveFormsModule, TranslocoDirective, ButtonModule, InputTextModule],
  templateUrl: './onboarding.html',
  styleUrl: './onboarding.scss'
})
export class Onboarding {
  private readonly auth = inject(AuthService);
  private readonly profiles = inject(ProfileService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly state = this.profiles.state;
  protected readonly busy = signal(false);
  protected readonly errorKey = signal<string | null>(null);
  protected readonly levels = ['Bachelor', 'Master', 'Other'];
  protected readonly languages = ['Arabic', 'Chinese', 'English', 'French', 'German', 'Hindi', 'Italian', 'Japanese', 'Korean', 'Polish', 'Portuguese', 'Russian', 'Spanish', 'Turkish', 'Ukrainian', 'Vietnamese'];
  protected readonly semesters = Array.from({ length: 8 }, (_, i) => i + 1);
  protected readonly form = this.fb.group({
    degree_program: ['', [Validators.required, Validators.maxLength(150)]],
    degree_level: ['', [Validators.required, Validators.maxLength(30), Validators.pattern(/^(Bachelor|Master|Other)$/)]],
    semester: [0, [Validators.min(1), Validators.max(8), Validators.required]],
    native_language: ['', [Validators.required, Validators.maxLength(50)]]
  });
  private owner: string | null = null;

  constructor() {
    effect(() => {
      const profile = this.profiles.profile();
      const user = this.auth.currentUser();
      const owner = user ? `${user.id}:${this.auth.sessionGeneration}` : null;
      untracked(() => {
        if (owner !== this.owner) {
          this.owner = owner;
          this.form.reset();
          this.errorKey.set(null);
        }
        if (profile && !this.form.dirty) {
          this.form.reset({
            degree_program: profile.degree_program ?? '',
            degree_level: profile.degree_level && this.levels.includes(profile.degree_level) ? profile.degree_level : '',
            semester: profile.semester && this.semesters.includes(profile.semester) ? profile.semester : 0,
            native_language: profile.native_language ?? ''
          });
        }
      });
    });
  }

  protected submit(): void {
    if (this.busy() || this.state().status !== 'ready') return;
    this.errorKey.set(null);
    const value = this.form.getRawValue();
    this.form.patchValue({
      degree_program: value.degree_program.trim(),
      degree_level: value.degree_level.trim(),
      native_language: value.native_language.trim()
    });
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    this.busy.set(true);
    this.profiles.updateProfile(this.form.getRawValue()).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busy.set(false))
    ).subscribe({
      next: profile => {
        if (profile.is_complete) this.form.markAsPristine();
        else this.errorKey.set('onboarding.incomplete');
      },
      error: (error: unknown) => this.showError(error)
    });
  }

  protected retry(): void {
    if (this.busy()) return;
    this.errorKey.set(null);
    this.busy.set(true);
    this.profiles.retryProfile().pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busy.set(false))
    ).subscribe({ error: (error: unknown) => this.showError(error) });
  }

  protected logout(): void {
    this.auth.requestLogout();
  }

  private showError(error: unknown): void {
    this.errorKey.set(error instanceof ProfileError && error.code === 'PROFILE_RETRY_COOLDOWN_ACTIVE'
      ? 'onboarding.cooldown' : error instanceof ProfileError && error.code === 'PROFILE_OFFLINE'
        ? 'onboarding.offline' : 'onboarding.error');
  }
}
