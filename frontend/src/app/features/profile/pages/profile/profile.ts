import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoDirective } from '@jsverse/transloco';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ProfileResponse, ProfileUpdate } from '../../data-access/profile.models';
import { ButtonModule } from 'primeng/button';
import { AuthService } from '../../../../core/auth/auth.service';
import { ProfileService } from '../../data-access/profile.service';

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
  readonly state = this.profiles.state;
  readonly profile = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.profile : null;
  });
  readonly email = computed(() => this.auth.currentUser()?.email ?? '');
  readonly initials = computed(() => {
    const profile = this.profile();
    return profile ? [profile.first_name, profile.last_name]
      .map(name => Array.from(name.trim())[0] ?? '').join('').toUpperCase() : '';
  });

  private readonly draft = signal<{ profile: ProfileResponse; generation: number } | null>(null);
  readonly saving = signal(false);
  readonly failed = signal(false);
  private readonly savedGeneration = signal<number | null>(null);
  readonly saved = computed(() => this.profile() !== null && this.savedGeneration() === this.auth.sessionGeneration);
  readonly editing = computed(() => {
    const draft = this.draft();
    const profile = this.profile();
    return draft !== null && profile !== null && draft.profile.id === profile.id &&
      draft.generation === this.auth.sessionGeneration && draft.profile.updated_at === profile.updated_at;
  });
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

  beginEdit(): void {
    const p = this.profile();
    if (!p || this.saving()) return;
    this.form.reset({ native_language: p.native_language ?? '', first_name: p.first_name, last_name: p.last_name,
      degree_program: p.degree_program ?? '', degree_level: p.degree_level ?? '',
      semester: p.semester, bio: p.bio ?? '', academic_goals: p.academic_goals ?? '' });
    this.failed.set(false);
    this.savedGeneration.set(null);
    this.draft.set({ profile: p, generation: this.auth.sessionGeneration });
  }

  cancel(): void {
    if (this.saving()) return;
    this.draft.set(null);
    this.failed.set(false);
  }

  save(): void {
    if (!this.editing() || this.saving()) return;
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    const draft = this.draft();
    if (!draft) return;
    const value = this.form.getRawValue();
    const normalized: ProfileUpdate = { ...value, first_name: value.first_name.trim(),
      last_name: value.last_name.trim(), degree_program: value.degree_program.trim(),
      degree_level: value.degree_level.trim(), bio: value.bio.trim() || null,
      academic_goals: value.academic_goals.trim() || null,
      native_language: value.native_language.trim() };
    const payload: ProfileUpdate = {};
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

  retry(): void {
    this.profiles.retryProfile().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      error: () => { /* The shared profile state owns load errors. */ },
    });
  }
}
