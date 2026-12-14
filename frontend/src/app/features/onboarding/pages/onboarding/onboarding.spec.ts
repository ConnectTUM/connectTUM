/**
 * Checks onboarding form prefill, mandatory-field submission, supported choices
 * and sign-out delegation using profile and authentication doubles.
 */
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../../core/auth/auth.service';
import { ProfileService } from '../../../profile/data-access/profile.service';
import { ProfileResponse } from '../../../profile/data-access/profile.models';
import { ProfileState } from '../../../profile/data-access/profile-state';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';
import { Onboarding } from './onboarding';

describe('Onboarding', () => {
  const profile: ProfileResponse = {
    id: 'student', first_name: 'Test', last_name: 'Student',
    degree_program: 'Informatics', degree_level: 'Bachelor', semester: 2,
    native_language: 'German', learning_languages: null, bio: null,
    academic_goals: null, created_at: '2026-01-01', updated_at: '2026-01-01',
    is_complete: false
  };

  // Supply a ready profile with configurable saved values. The update observable returns a
  // completed fixture without changing the ProfileService state signal.
  async function setup(initialProfile = profile) {
    const state = signal<ProfileState>({ status: 'ready', profile: initialProfile });
    const updateProfile = vi.fn(() => of({ ...profile, is_complete: true }));
    const requestLogout = vi.fn();
    await TestBed.configureTestingModule({
      imports: [Onboarding, getTranslocoTestingModule()],
      providers: [
        { provide: AuthService, useValue: { currentUser: signal({ id: 'student' }), sessionGeneration: 1, requestLogout } },
        { provide: ProfileService, useValue: { state, profile: signal(initialProfile), updateProfile, retryProfile: vi.fn(() => of(profile)) } }
      ]
    }).compileComponents();
    const fixture = TestBed.createComponent(Onboarding);
    fixture.detectChanges();
    return { fixture, updateProfile, requestLogout };
  }

  it('prefills existing values and submits only mandatory fields', async () => {
    const { fixture, updateProfile } = await setup();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector<HTMLInputElement>('#degree-program')?.value).toBe('Informatics');
    root.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(updateProfile).toHaveBeenCalledWith({ degree_program: 'Informatics', degree_level: 'Bachelor', semester: 2, native_language: 'German' });
  });

  it('rejects whitespace-only program names', async () => {
    const { fixture, updateProfile } = await setup();
    const root: HTMLElement = fixture.nativeElement;
    const input = root.querySelector<HTMLInputElement>('#degree-program')!;
    input.value = '   ';
    input.dispatchEvent(new Event('input'));
    root.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it('offers only the supported degree levels and semesters', async () => {
    const { fixture } = await setup();
    const root: HTMLElement = fixture.nativeElement;
    const levels = Array.from(root.querySelectorAll<HTMLOptionElement>('#degree-level option'));
    expect(levels.slice(1).map(option => option.value)).toEqual(['Bachelor', 'Master', 'Other']);
    const semesters = Array.from(root.querySelectorAll<HTMLOptionElement>('#semester option'));
    expect(semesters.slice(1).map(option => option.textContent?.trim())).toEqual(
      ['1', '2', '3', '4', '5', '6', '7', '8']
    );
  });

  it.each([
    { ...profile, degree_level: 'Doctorate' },
    { ...profile, semester: 9 }
  ])('requires unsupported saved values to be corrected', async initialProfile => {
    const { fixture, updateProfile } = await setup(initialProfile);
    const root: HTMLElement = fixture.nativeElement;
    root.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(updateProfile).not.toHaveBeenCalled();
  });

  it('delegates logout to authentication', async () => {
    const { fixture, requestLogout } = await setup();
    const root: HTMLElement = fixture.nativeElement;
    root.querySelector<HTMLButtonElement>('.logout')?.click();
    expect(requestLogout).toHaveBeenCalledOnce();
  });
});
