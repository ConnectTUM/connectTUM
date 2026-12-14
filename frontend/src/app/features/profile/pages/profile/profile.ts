import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoDirective } from '@jsverse/transloco';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ProfileResponse, ProfileUpdate } from '../../data-access/profile.models';
import { ButtonModule } from 'primeng/button';
import { AuthService } from '../../../../core/auth/auth.service';
import { ProfileService } from '../../data-access/profile.service';

/**
 * Presents the current account's profile and owns its edit form and feedback.
 * ProfileService starts tracking at application bootstrap, loads
 * `/api/v1/profiles/me` when an authenticated owner is available and shares the
 * confirmed snapshot. Entering this page uses that state without a fresh GET.
 * ProfileService also owns PATCH dispatch, response validation and recovery.
 *
 * Students need a ready profile with the backend's `is_complete` flag to
 * enter and stay on this route. Missing or unavailable profile state can send
 * a student to onboarding. Administrators bypass the completeness guard.
 * The form validates the edit before submission. The backend
 * evaluates completeness from the stored names, academic fields and native
 * language and returns the result in the profile response.
 */
@Component({
  imports: [TranslocoDirective, ButtonModule, ReactiveFormsModule],
  selector: 'app-profile',
  styleUrl: './profile.scss',
  templateUrl: './profile.html',
})
export class Profile {
  private readonly profiles = inject(ProfileService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  /**
   * Ready state displays the confirmed snapshot, including while a PATCH is
   * pending. Idle and loading show the loading view. Missing and unavailable
   * have distinct messages and share a retry action.
   */
  readonly state = this.profiles.state;
  readonly profile = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.profile : null;
  });
  /** Read-only account email from the authenticated user, outside the profile form. */
  readonly email = computed(() => this.auth.currentUser()?.email ?? '');
  /** Build the initials avatar from the first character of each trimmed name. */
  readonly initials = computed(() => {
    const profile = this.profile();
    return profile ? [profile.first_name, profile.last_name]
      .map(name => Array.from(name.trim())[0] ?? '').join('').toUpperCase() : '';
  });

  private readonly draft = signal<{ profile: ProfileResponse; generation: number } | null>(null);
  readonly saving = signal(false);
  readonly failed = signal(false);
  private readonly savedGeneration = signal<number | null>(null);
  /** Scope success feedback to a ready profile in the session that submitted the edit. */
  readonly saved = computed(() => this.profile() !== null && this.savedGeneration() === this.auth.sessionGeneration);
  /**
   * Show and accept the draft only while its profile ID, session generation and
   * original `updated_at` match current state. This check is local to the page.
   * The PATCH carries no version precondition, so concurrent edits to the
   * same field can overwrite each other.
   */
  readonly editing = computed(() => {
    const draft = this.draft();
    const profile = this.profile();
    return draft !== null && profile !== null && draft.profile.id === profile.id &&
      draft.generation === this.auth.sessionGeneration && draft.profile.updated_at === profile.updated_at;
  });
  /**
   * Edits names, degree programme and level, semester, native language, bio
   * and academic goals. Required text must contain a non-whitespace character
   * and meet its length limit. Semester must be an integer from 1 through 20.
   * The template offers Bachelor, Master, Doctorate and Other and keeps a
   * stored custom level selectable. Programme and native language are free text.
   * Bio and goals are optional, with a 2,000-character limit on goals.
   *
   * The language section displays and edits native language only. Stored
   * learning languages are outside the form. The page uses initials for the
   * avatar and has no photo upload or account editing controls.
   */
  readonly form = new FormGroup({
    native_language: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(50)] }),
    first_name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)] }),
    last_name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)] }),
    degree_program: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(150)] }),
    degree_level: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(30)] }),
    semester: new FormControl<number | null>(null, [Validators.required, Validators.min(1), Validators.max(20), Validators.pattern(/^\d+$/)]),
    bio: new FormControl('', { nonNullable: true }),
    academic_goals: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(2000)] }),
  });

  /** Start from the latest confirmed snapshot and bind the draft to its owner. */
  beginEdit(): void {
    const p = this.profile();
    if (!p || this.saving()) return;
    // Reset touched and dirty state and represent nullable text with empty controls.
    this.form.reset({ native_language: p.native_language ?? '', first_name: p.first_name, last_name: p.last_name,
      degree_program: p.degree_program ?? '', degree_level: p.degree_level ?? '',
      semester: p.semester, bio: p.bio ?? '', academic_goals: p.academic_goals ?? '' });
    this.failed.set(false);
    this.savedGeneration.set(null);
    this.draft.set({ profile: p, generation: this.auth.sessionGeneration });
  }

  /** Close the editor without saving. The next edit resets from the shared snapshot. */
  cancel(): void {
    if (this.saving()) return;
    this.draft.set(null);
    this.failed.set(false);
  }

  /**
   * Submit changed fields through ProfileService after local validation. An
   * empty delta closes the editor without a request or success message. The
   * backend preserves omitted fields, including any stored learning languages.
   * While the write is pending, the fieldset is disabled and the page rejects
   * repeat saves and cancellation. The service rejects overlapping writes for
   * the current owner and publishes the accepted response before notifying the page.
   *
   * A rejection that retains the ready snapshot leaves the draft visible with a
   * generic save error. A 404 or an uncertain write outcome can replace ready
   * state and hide the form. A failed response can follow a committed PATCH.
   * Recovery checks server state through a read. Destroying the page ends its
   * subscription while the shared service can still process the write result.
   */
  save(): void {
    if (!this.editing() || this.saving()) return;
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    const draft = this.draft();
    if (!draft) return;
    const value = this.form.getRawValue();
    // Trim form text after validation. Blank optional text requests clearing with null.
    const normalized: ProfileUpdate = { ...value, first_name: value.first_name.trim(),
      last_name: value.last_name.trim(), degree_program: value.degree_program.trim(),
      degree_level: value.degree_level.trim(), bio: value.bio.trim() || null,
      academic_goals: value.academic_goals.trim() || null,
      native_language: value.native_language.trim() };
    const payload: ProfileUpdate = {};
    // Compare normalized values with the captured snapshot, independent of form dirtiness.
    for (const key of Object.keys(normalized) as (keyof ProfileUpdate)[]) {
      const previous = draft.profile[key];
      if (JSON.stringify(normalized[key]) !== JSON.stringify(previous)) {
        Object.assign(payload, { [key]: normalized[key] });
      }
    }
    if (Object.keys(payload).length === 0) {
      this.cancel();
      return;
    }
    this.saving.set(true);
    this.failed.set(false);
    this.profiles.updateProfile(payload).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.saving.set(false);
        // Close the editor and show success only for the session that submitted it.
        if (draft.generation === this.auth.sessionGeneration) {
          this.draft.set(null);
          this.savedGeneration.set(draft.generation);
        }
      },
      error: () => {
        this.saving.set(false);
        if (draft.generation === this.auth.sessionGeneration) this.failed.set(true);
      },
    });
  }

  /**
   * Ask the service to recover a missing or unavailable profile through its
   * normal load path. Connectivity and cooldown checks can block the GET.
   * The service can also retry an unavailable profile on reconnect. The page
   * renders shared read state and has no separate retry error or busy flag.
   */
  retry(): void {
    this.profiles.retryProfile().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      error: () => { /* The shared profile state owns load errors. */ },
    });
  }
}
