/**
 * Exercises saved preference prefill, local validation and payload
 * normalization through the matching form fixture. Emission checks cover the
 * contract with the page.
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormGroupDirective } from '@angular/forms';
import { By } from '@angular/platform-browser';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';
import { MatchingRequestUpsert } from '../../data-access/matching.models';
import { MatchingPreferences } from './matching-preferences';

const preferences: MatchingRequestUpsert = {
  course: 'Algorithms', study_objectives: ['exam_preparation'], academic_ambition: 'balanced',
  collaboration_preference: 'peer_collaboration', meeting_formats: ['online'], campuses: [],
  min_capacity: 2, max_capacity: 4, min_session_duration: 60, max_session_duration: 120,
  availability: [{ weekday: 1, available_from: '14:00', available_until: '17:00' }],
};

describe('MatchingPreferences', () => {
  let fixture: ComponentFixture<MatchingPreferences>;
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [MatchingPreferences, getTranslocoTestingModule()] }).compileComponents();
    fixture = TestBed.createComponent(MatchingPreferences);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  // Set the saved preference input and run change detection so the test exercises the form’s
  // normal prefill effect.
  function prefill(value: MatchingRequestUpsert): void {
    fixture.componentRef.setInput('initialPreferences', value);
    fixture.detectChanges();
  }

  function submit(): void {
    const form = fixture.debugElement.query(By.directive(FormGroupDirective));
    (form.nativeElement as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
  }

  it('rejects incomplete preferences', () => {
    const listener = vi.fn();
    fixture.componentInstance.preferencesSubmitted.subscribe(listener);
    submit();
    expect(listener).not.toHaveBeenCalled();
  });

  it('restores and submits saved preferences', () => {
    const listener = vi.fn();
    fixture.componentInstance.preferencesSubmitted.subscribe(listener);
    prefill(preferences);
    submit();
    expect(listener).toHaveBeenCalledExactlyOnceWith(preferences);
  });

  it.each<MatchingRequestUpsert>([
    { ...preferences, max_capacity: 1 },
    { ...preferences, max_session_duration: 30 },
    { ...preferences, meeting_formats: ['hybrid'] },
    { ...preferences, availability: [{ weekday: 1, available_from: '17:00', available_until: '14:00' }] },
    { ...preferences, availability: [...preferences.availability, ...preferences.availability] },
  ])('rejects invalid saved criteria %#', value => {
    const listener = vi.fn();
    fixture.componentInstance.preferencesSubmitted.subscribe(listener);
    prefill(value);
    submit();
    expect(listener).not.toHaveBeenCalled();
  });

  it('clears campuses for online-only matching', () => {
    const listener = vi.fn();
    fixture.componentInstance.preferencesSubmitted.subscribe(listener);
    prefill({ ...preferences, campuses: ['garching'] });
    submit();
    expect(listener).toHaveBeenCalledExactlyOnceWith(preferences);
  });

  it('normalizes saved times to minute precision', () => {
    const listener = vi.fn();
    fixture.componentInstance.preferencesSubmitted.subscribe(listener);
    prefill({ ...preferences, availability: [{ weekday: 1, available_from: '14:00:00', available_until: '17:00:00' }] });
    submit();
    expect(listener).toHaveBeenCalledExactlyOnceWith(preferences);
  });

  it('shows field errors only after submission', () => {
    expect(fixture.nativeElement.querySelector('.field-error')).toBeNull();
    submit();
    expect(fixture.nativeElement.querySelectorAll('.field-error').length).toBeGreaterThan(1);
  });

  it('prevents submission while busy', () => {
    const listener = vi.fn();
    fixture.componentInstance.preferencesSubmitted.subscribe(listener);
    prefill(preferences);
    fixture.componentRef.setInput('busy', true);
    fixture.detectChanges();
    submit();
    expect(listener).not.toHaveBeenCalled();
  });
});
