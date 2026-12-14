/**
 * Exercises card rendering, localization and emitted actions from supplied
 * group data. Capacity and membership assertions cover controls derived from
 * the displayed snapshot.
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GroupResponse } from '../../../groups/data-access/group.models';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';
import { StudyGroupCard } from './study-group-card';

const group: GroupResponse = {
  id: 'group-1', type: 'study', course_name: 'Linear Algebra', course_code: 'MA1001',
  study_objectives: ['exam_preparation'], academic_ambition: 'balanced', collaboration_preference: 'peer_collaboration', meeting_format: 'online', campus: null, weekday: 1, start_time: '16:00:00', end_time: '18:00:00',
  member_count: 2, is_member: false, max_members: 5, description: 'Weekly exercises', created_by: null,
  language: null, offered_level: null, desired_level: null,
  created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z'
};

describe('StudyGroupCard', () => {
  let fixture: ComponentFixture<StudyGroupCard>;
  const buttons = () => fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>;
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StudyGroupCard, getTranslocoTestingModule()]
    }).compileComponents();
    fixture = TestBed.createComponent(StudyGroupCard);
    fixture.componentRef.setInput('group', group);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('renders group information', () => {
    const text = fixture.nativeElement.textContent;
    for (const value of ['Linear Algebra', 'MA1001', 'Exam preparation', 'Monday', '16:00–18:00', '2 / 5', 'Weekly exercises']) {
      expect(text).toContain(value);
    }
  });

  it('emits the group ID for each action', () => {
    const details = vi.fn();
    const join = vi.fn();
    fixture.componentInstance.viewDetails.subscribe(details);
    fixture.componentInstance.joinGroup.subscribe(join);
    buttons()[0].click();
    buttons()[1].click();
    expect(details).toHaveBeenCalledExactlyOnceWith(group.id);
    expect(join).toHaveBeenCalledExactlyOnceWith(group.id);
  });

  it.each(['joining', 'joinDisabled'])('disables joining when %s is true', (name) => {
    fixture.componentRef.setInput(name, true);
    fixture.detectChanges();
    expect(buttons()[1].disabled).toBe(true);
    expect(buttons()[0].disabled).toBe(false);
  });

  it('disables joining when full', () => {
    fixture.componentRef.setInput('group', { ...group, member_count: 5 });
    fixture.detectChanges();
    expect(buttons()[1].disabled).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Full');
  });

  it.each([null, 'creator-id'])('keeps details but hides join for members (created by: %s)', (created_by) => {
    fixture.componentRef.setInput('group', { ...group, is_member: true, created_by });
    fixture.detectChanges();
    expect(buttons().length).toBe(1);
    expect(fixture.nativeElement.querySelector('.membership-badge').textContent).toContain('Joined');
  });

  it('handles missing optional information', () => {
    fixture.componentRef.setInput('group', { ...group, course_name: null, course_code: null,
      description: null, study_objectives: null, weekday: null, start_time: null, end_time: null });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.description')).toBeNull();
    expect(fixture.nativeElement.querySelector('.course-code')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Not specified');
  });

  it.each(['garching', 'Garching', ' GARCHING '])('renders a known campus label for %s', (campus) => {
    fixture.componentRef.setInput('group', { ...group, campus, meeting_format: 'in_person' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Garching');
  });

  it('preserves custom campus names', () => {
    fixture.componentRef.setInput('group', { ...group, campus: 'Custom Campus', meeting_format: 'in_person' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Custom Campus');
  });

  it('localizes Munich when the language changes', async () => {
    fixture.componentRef.setInput('group', { ...group, campus: 'munich', meeting_format: 'in_person' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Munich');
    TestBed.inject(TranslocoService).setActiveLang('de');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('München');
  });

  it('updates translated labels when the language changes', async () => {
    TestBed.inject(TranslocoService).setActiveLang('de');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Montag');
    expect(fixture.nativeElement.textContent).toContain('Prüfungsvorbereitung');
  });
});
