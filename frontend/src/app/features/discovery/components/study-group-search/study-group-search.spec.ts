import { ComponentFixture, TestBed } from '@angular/core/testing';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';
import { StudyGroupSearch } from './study-group-search';

describe('StudyGroupSearch', () => {
  let fixture: ComponentFixture<StudyGroupSearch>;
  let root: HTMLElement;
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [StudyGroupSearch, getTranslocoTestingModule()] }).compileComponents();
    fixture = TestBed.createComponent(StudyGroupSearch);
    root = fixture.nativeElement;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  function submit(): void {
    root.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
  }

  it('rejects empty criteria', () => {
    const listener = vi.fn();
    fixture.componentInstance.searchRequested.subscribe(listener);
    submit();
    expect(listener).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('adds and removes alternative slots', () => {
    root.querySelector<HTMLButtonElement>('button[type="button"]')?.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('input[type="time"]').length).toBe(4);
    root.querySelector<HTMLButtonElement>('button[type="button"]')?.click();
    fixture.detectChanges();
    expect(root.querySelectorAll('input[type="time"]').length).toBe(2);
  });

  it('emits valid criteria', () => {
    const listener = vi.fn();
    fixture.componentInstance.searchRequested.subscribe(listener);
    for (const [id, value] of [['study-search-course', ' Linear Algebra '], ['study-from-0', '14:00'], ['study-until-0', '16:00']]) {
      const element = root.querySelector<HTMLInputElement>('#' + id)!;
      element.value = value;
      element.dispatchEvent(new Event('input'));
    }
    const goal = root.querySelector<HTMLSelectElement>('#study-search-goal')!;
    goal.value = 'good_grades';
    goal.dispatchEvent(new Event('change'));
    submit();
    expect(listener).toHaveBeenCalledExactlyOnceWith({ course: 'Linear Algebra', academic_goal: 'good_grades', slots: [{ weekday: 1, available_from: '14:00', available_until: '16:00' }] });
  });
});
