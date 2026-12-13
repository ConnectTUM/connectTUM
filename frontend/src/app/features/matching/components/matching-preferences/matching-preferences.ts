import { ChangeDetectionStrategy, Component, effect, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { MultiSelectModule } from 'primeng/multiselect';
import { Weekday } from '../../../groups/data-access/group.models';
import { AcademicAmbition, ACADEMIC_AMBITIONS, CollaborationPreference, COLLABORATION_PREFERENCES, MeetingFormat, MEETING_FORMATS, StudyObjective, STUDY_OBJECTIVES } from '../../../groups/data-access/study-preferences.models';
import { MatchingAvailabilitySlot, MatchingRequestUpsert } from '../../data-access/matching.models';
import { isMatchingRequestUpsert } from '../../data-access/matching-response.validation';

@Component({
  selector: 'app-matching-preferences',
  imports: [ReactiveFormsModule, TranslocoDirective, ButtonModule, InputTextModule, MultiSelectModule],
  templateUrl: './matching-preferences.html',
  styleUrl: './matching-preferences.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MatchingPreferences {
  private readonly fb = inject(NonNullableFormBuilder);
  readonly initialPreferences = input<MatchingRequestUpsert | null>(null);
  readonly busy = input(false);
  readonly preferencesSubmitted = output<MatchingRequestUpsert>();
  protected readonly objectives = [...STUDY_OBJECTIVES];
  protected readonly formats = [...MEETING_FORMATS];
  protected readonly ambitions = ACADEMIC_AMBITIONS;
  protected readonly collaborations = COLLABORATION_PREFERENCES;
  protected readonly campuses = ['munich', 'garching', 'weihenstephan', 'straubing', 'heilbronn'];
  protected readonly weekdays: Weekday[] = [1, 2, 3, 4, 5, 6, 7];
  protected submitted = false;
  protected readonly form = this.fb.group({
    course: '',
    study_objectives: this.fb.control<StudyObjective[]>([]),
    academic_ambition: this.fb.control<AcademicAmbition | ''>(''),
    collaboration_preference: this.fb.control<CollaborationPreference | ''>(''),
    meeting_formats: this.fb.control<MeetingFormat[]>([]),
    campuses: this.fb.control<string[]>([]),
    min_capacity: 2,
    max_capacity: 5,
    min_session_duration: 60,
    max_session_duration: 120,
    availability: this.fb.array([this.newSlot()]),
  });

  constructor() {
    effect(() => {
      const preferences = this.initialPreferences();
      if (!preferences) return;
      const { availability, ...fields } = preferences;
      this.form.patchValue(fields);
      const slots = this.form.controls.availability;
      while (slots.length > availability.length) slots.removeAt(slots.length - 1);
      availability.forEach((slot, index) => {
        if (index < slots.length) slots.at(index).setValue(slot);
        else slots.push(this.newSlot(slot));
      });
      this.form.markAsPristine();
      this.submitted = false;
    });
    effect(() => {
      if (this.busy()) this.form.disable();
      else this.form.enable();
    });
  }

  private newSlot(slot?: MatchingAvailabilitySlot) {
    return this.fb.group({
      weekday: this.fb.control<Weekday>(slot?.weekday ?? 1),
      available_from: slot?.available_from ?? '',
      available_until: slot?.available_until ?? '',
    });
  }

  protected get physical(): boolean {
    return (this.form.controls.meeting_formats.value ?? []).some(format => format !== 'online');
  }

  protected addSlot(): void {
    if (!this.busy() && this.form.controls.availability.length < 28) {
      this.form.controls.availability.push(this.newSlot());
    }
  }

  protected removeSlot(index: number): void {
    if (!this.busy() && this.form.controls.availability.length > 1) {
      this.form.controls.availability.removeAt(index);
    }
  }

  protected get payload() {
    const value = this.form.getRawValue();
    return { ...value, course: value.course.trim(), campuses: this.physical ? value.campuses : [] };
  }

  protected get valid(): boolean {
    return isMatchingRequestUpsert(this.payload);
  }

  protected submit(): void {
    if (this.busy()) return;
    this.submitted = true;
    this.form.markAllAsTouched();
    const payload = this.payload;
    if (isMatchingRequestUpsert(payload)) this.preferencesSubmitted.emit(payload);
  }
}
