/**
 * Exercises the study-group creation form’s local validation and emitted
 * payload. Persistence and creation outcomes belong to the parent page and API.
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StudyGroupCreateForm } from './study-group-create';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';

describe('StudyGroupCreateForm', () => {
  let fixture: ComponentFixture<StudyGroupCreateForm>;
  const emitted = vi.fn();
  function set(name: string, value: string): void {
    const field = fixture.nativeElement.querySelector(`[formControlName="${name}"]`) as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input'));
  }
  // Start from a submittable form so each parameterized case isolates a field or schedule
  // constraint.
  function valid(): void {
    set('course_name', ' Algebra ');
    const objective = fixture.nativeElement.querySelector('input[type="checkbox"]') as HTMLInputElement;
    objective.checked = true;
    objective.dispatchEvent(new Event('change'));
    set('academic_ambition', 'pass_oriented');
    set('collaboration_preference', 'peer_collaboration');
    set('meeting_format', 'online');
    fixture.detectChanges();
    set('start_time', '10:00');
    set('end_time', '12:00');
  }
  function submit(): void {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    fixture.detectChanges();
  }
  beforeEach(async () => {
    emitted.mockReset();
    await TestBed.configureTestingModule({ imports: [StudyGroupCreateForm, getTranslocoTestingModule()] }).compileComponents();
    fixture = TestBed.createComponent(StudyGroupCreateForm);
    fixture.componentInstance.createRequested.subscribe(emitted);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });
  it('rejects empty fields', () => { submit(); expect(emitted).not.toHaveBeenCalled(); });
  it.each([['course_name', '   '], ['end_time', '09:00'], ['max_members', '1'], ['max_members', '2.5']])('rejects invalid %s (%s)', (name, value) => {
    valid(); set(name, value); submit(); expect(emitted).not.toHaveBeenCalled();
  });
  it('emits normalized payload', () => {
    valid(); set('course_code', ' MA1001 '); submit();
    expect(emitted).toHaveBeenCalledExactlyOnceWith({ type: 'study', course_name: 'Algebra', course_code: 'MA1001', study_objectives: ['exam_preparation'], academic_ambition: 'pass_oriented', collaboration_preference: 'peer_collaboration', meeting_format: 'online', campus: null, weekday: 1, start_time: '10:00', end_time: '12:00', max_members: 4, description: null });
  });
  it.each(['busy', 'blocked'])('prevents submission when %s', (input) => {
    valid(); fixture.componentRef.setInput(input, true); fixture.detectChanges(); submit(); expect(emitted).not.toHaveBeenCalled();
  });
});
