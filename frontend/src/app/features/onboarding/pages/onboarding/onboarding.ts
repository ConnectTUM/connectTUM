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

/**
 * Collects the academic and native-language fields needed to complete a
 * student's profile. ProfileService owns initial loading and the accepted
 * snapshot. The root observes confirmed completion and resumes the sanitized
 * onboarding return destination with study discovery as the fallback. The
 * onboarding guard also redirects administrators and already complete users
 * when they enter the route. Destination guards still apply.
 */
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
  /** Drives form visibility, loading and the missing or unavailable recovery view. */
  protected readonly state = this.profiles.state;
  /** Serializes this page's save and retry actions and disables form controls during work. */
  protected readonly busy = signal(false);
  protected readonly errorKey = signal<string | null>(null);
  /** Degree-level choices for the select, with labels localized by the template. */
  protected readonly levels = ['Bachelor', 'Master', 'Other'];
  /** English datalist suggestions for a free-text native language field. */
  protected readonly languages = ['Arabic', 'Chinese', 'English', 'French', 'German', 'Hindi', 'Italian', 'Japanese', 'Korean', 'Polish', 'Portuguese', 'Russian', 'Spanish', 'Turkish', 'Ukrainian', 'Vietnamese'];
  protected readonly semesters = Array.from({ length: 8 }, (_, i) => i + 1);
  /**
   * Requires a program up to 150 characters, one of three degree levels,
   * a semester from 1 through 8 in the UI and a native language up to 50
   * characters. The backend PATCH schema accepts nonblank degree-level text
   * up to 30 characters and integer semesters through 20. Names already
   * stored on the profile also contribute to the backend completeness check.
   */
  protected readonly form = this.fb.group({
    degree_program: ['', [Validators.required, Validators.maxLength(150)]],
    degree_level: ['', [Validators.required, Validators.maxLength(30), Validators.pattern(/^(Bachelor|Master|Other)$/)]],
    semester: [0, [Validators.min(1), Validators.max(8), Validators.required]],
    native_language: ['', [Validators.required, Validators.maxLength(50)]]
  });
  private owner: string | null = null;

  /**
   * Observes the current profile and authenticated owner for the lifetime
   * of the page. Ownership combines the account ID and session generation.
   */
  constructor() {
    effect(() => {
      const profile = this.profiles.profile();
      const user = this.auth.currentUser();
      const owner = user ? `${user.id}:${this.auth.sessionGeneration}` : null;
      // Keep form and feedback work outside dependency tracking. Discard
      // dirty values when the authenticated owner changes or becomes unavailable.
      untracked(() => {
        if (owner !== this.owner) {
          this.owner = owner;
          this.form.reset();
          this.errorKey.set(null);
        }
        // Preserve edits for the same owner. Saved levels or semesters outside
        // the UI choices use the empty placeholders and require selection.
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

  /**
   * Sends the four required form values as a partial update to the current
   * ready profile. The PATCH omits names and optional profile fields and
   * includes each onboarding field even when its value is unchanged.
   */
  protected submit(): void {
    if (this.busy() || this.state().status !== 'ready') return;
    this.errorKey.set(null);
    const value = this.form.getRawValue();
    // Validate trimmed text so whitespace-only required fields fail locally.
    this.form.patchValue({
      degree_program: value.degree_program.trim(),
      degree_level: value.degree_level.trim(),
      native_language: value.native_language.trim()
    });
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    this.busy.set(true);
    // Destruction detaches callbacks and finalization releases the UI lock.
    // ProfileService can still process the outcome of an in-progress write.
    this.profiles.updateProfile(this.form.getRawValue()).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busy.set(false))
    ).subscribe({
      next: profile => {
        // The accepted server flag determines completion. Even a successful
        // PATCH can return an incomplete profile. The root owns navigation.
        if (profile.is_complete) this.form.markAsPristine();
        else this.errorKey.set('onboarding.incomplete');
      },
      error: (error: unknown) => this.showError(error)
    });
  }

  /**
   * Retries the profile read from the recovery view. A failed write can
   * leave persistence uncertain. A fresh GET can confirm saved values or
   * completion, subject to the service's connectivity and cooldown checks.
   * A missing profile can only be read again here. Account finalization
   * owns initial profile creation.
   */
  protected retry(): void {
    if (this.busy()) return;
    this.errorKey.set(null);
    this.busy.set(true);
    this.profiles.retryProfile().pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busy.set(false))
    ).subscribe({ error: (error: unknown) => this.showError(error) });
  }

  /** Delegates sign-out and its resulting route transition to shared session handling. */
  protected logout(): void {
    this.auth.requestLogout();
  }

  /** Maps offline and cooldown errors explicitly and uses generic feedback otherwise. */
  private showError(error: unknown): void {
    this.errorKey.set(error instanceof ProfileError && error.code === 'PROFILE_RETRY_COOLDOWN_ACTIVE'
      ? 'onboarding.cooldown' : error instanceof ProfileError && error.code === 'PROFILE_OFFLINE'
        ? 'onboarding.offline' : 'onboarding.error');
  }
}
