/**
 * Exercises profile rendering and editing with a signal-backed ProfileService
 * double. The suite checks normalized changed fields, local validation and form
 * behavior while saving. The edit cases keep the profile ID, generation and
 * snapshot timestamp stable, so they exercise an already-owned draft.
 */
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../core/auth/auth.service';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';
import { ProfileService } from '../../data-access/profile.service';
import { ProfileState } from '../../data-access/profile-state';
import { ProfileResponse, ProfileUpdate } from '../../data-access/profile.models';
import { Profile } from './profile';

const profile: ProfileResponse = {
  id: '00000000-0000-4000-8000-000000000001', first_name: 'Ada', last_name: 'Lovelace',
  degree_program: 'Informatics', degree_level: 'Bachelor', semester: 3,
  bio: null, native_language: 'English', learning_languages: [
    { language: 'German', proficiency: 'B2', goal: 'Conversation' },
  ], academic_goals: null, created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z', is_complete: true,
};

describe('Profile', () => {
  let fixture: ComponentFixture<Profile>;
  const state = signal<ProfileState>({ status: 'ready', profile });
  const retryProfile = vi.fn(() => of(profile));

  const updateProfile = vi.fn<(payload: ProfileUpdate) => import('rxjs').Observable<ProfileResponse>>();
  const auth = { currentUser: signal({ email: 'ada@tum.de' }), sessionGeneration: 1 };

  beforeEach(async () => {
    auth.sessionGeneration = 1;
    updateProfile.mockReset();
    updateProfile.mockReturnValue(of(profile));
    state.set({ status: 'ready', profile });
    retryProfile.mockClear();
    await TestBed.configureTestingModule({
      imports: [Profile, getTranslocoTestingModule()],
      providers: [
        { provide: ProfileService, useValue: { state, retryProfile, updateProfile } },
        { provide: AuthService, useValue: auth },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(Profile);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('displays the profile and language information', () => {
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('h1')?.textContent?.trim()).toBe('Ada Lovelace');
    expect(element.textContent).toContain('ada@tum.de');
    expect(element.textContent).toContain('English');
    expect(element.textContent).not.toContain('German');
    expect(element.querySelector('.identity')?.textContent).not.toContain('ada@tum.de');
    expect(element.textContent).toContain('Not specified');
    expect(element.querySelector('.avatar')?.textContent?.trim()).toBe('AL');
  });

  it('hides previous profile data while loading', () => {
    state.set({ status: 'loading' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Loading profile');
    expect(fixture.nativeElement.textContent).not.toContain('Ada Lovelace');
  });

  it('offers retry when the profile is unavailable', () => {
    state.set({ status: 'unavailable' });
    fixture.detectChanges();
    fixture.nativeElement.querySelector('button').click();
    expect(retryProfile).toHaveBeenCalledTimes(1);
  });
  it('prepopulates the editing form', () => {
    const page = fixture.componentInstance;
    page.beginEdit();
    expect(page.editing()).toBe(true);
    expect(page.form.controls.first_name.value).toBe('Ada');
    expect(page.form.controls.native_language.value).toBe('English');
  });

  it('cancels without submitting changes', () => {
    const page = fixture.componentInstance;
    page.beginEdit();
    page.form.controls.first_name.setValue('Grace');
    page.cancel();
    expect(page.editing()).toBe(false);
    expect(updateProfile).not.toHaveBeenCalled();
    page.beginEdit();
    expect(page.form.controls.first_name.value).toBe('Ada');
  });

  it('skips unchanged submissions', () => {
    const page = fixture.componentInstance;
    page.beginEdit();
    page.save();
    expect(updateProfile).not.toHaveBeenCalled();
    expect(page.editing()).toBe(false);
  });

  it('submits only changed fields and shows success', () => {
    const page = fixture.componentInstance;
    page.beginEdit();
    page.form.controls.first_name.setValue(' Grace ');
    page.save();
    expect(updateProfile).toHaveBeenCalledWith({ first_name: 'Grace' });
    expect(page.editing()).toBe(false);
    expect(page.saved()).toBe(true);
  });

  it('rejects whitespace-only required fields', () => {
    const page = fixture.componentInstance;
    page.beginEdit();
    page.form.controls.first_name.setValue('   ');
    page.save();
    expect(page.form.invalid).toBe(true);
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it('rejects semesters outside the allowed range', () => {
    const page = fixture.componentInstance;
    page.beginEdit();
    for (const semester of [0, 21, 2.5]) {
      page.form.controls.semester.setValue(semester);
      page.save();
      expect(page.form.invalid).toBe(true);
    }
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it('updates native language without modifying stored learning languages', () => {
    const page = fixture.componentInstance;
    page.beginEdit();
    page.form.controls.native_language.setValue('French');
    page.save();
    expect(updateProfile).toHaveBeenCalledWith({ native_language: 'French' });
  });

  it('keeps email read-only during editing', () => {
    fixture.componentInstance.beginEdit();
    fixture.detectChanges();
    const email: HTMLInputElement = fixture.nativeElement.querySelector('#profile-email');
    expect(email.readOnly).toBe(true);
    expect(email.value).toBe('ada@tum.de');
  });

  it('does not render learning-language editing controls', () => {
    fixture.componentInstance.beginEdit();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[formArrayName="learning_languages"]')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('German');
  });

  // The error observable leaves the mocked state ready, exercising a rejected save with a usable
  // snapshot. The real service can publish missing or unavailable after other failures, which
  // hides the editor.
  it('preserves the draft when saving fails', () => {
    updateProfile.mockReturnValue(throwError(() => new Error('Network error')));
    const page = fixture.componentInstance;
    page.beginEdit();
    page.form.controls.bio.setValue('New biography');
    page.save();
    expect(page.failed()).toBe(true);
    expect(page.saving()).toBe(false);
    expect(page.editing()).toBe(true);
    expect(page.form.controls.bio.value).toBe('New biography');
  });

  // Hold the update open to exercise repeat saves and cancellation against the same pending draft.
  it('prevents duplicate submissions while saving', () => {
    const response = new Subject<ProfileResponse>();
    updateProfile.mockReturnValue(response);
    const page = fixture.componentInstance;
    page.beginEdit();
    page.form.controls.bio.setValue('New biography');
    page.save();
    page.save();
    page.cancel();
    expect(updateProfile).toHaveBeenCalledTimes(1);
    expect(page.editing()).toBe(true);
    response.next(profile);
    response.complete();
    expect(page.saving()).toBe(false);
    expect(page.editing()).toBe(false);
  });
});
