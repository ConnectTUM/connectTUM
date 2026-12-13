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
      availability.forEach((savedSlot, index) => {
        const slot = { ...savedSlot, available_from: this.minuteTime(savedSlot.available_from), available_until: this.minuteTime(savedSlot.available_until) };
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

  private minuteTime(value: string): string {
    return value.slice(0, 5);
  }

  protected fieldError(field: string): string | null {
    if (!this.submitted) return null;
    const p = this.payload;
    const integer = (value: number, min: number, max = Number.MAX_SAFE_INTEGER) =>
      Number.isSafeInteger(value) && value >= min && value <= max;
    switch (field) {
      case 'course': return !p.course || p.course.length > 150 ? 'course' : null;
      case 'study_objectives': return !p.study_objectives?.length ? 'objectives' : null;
      case 'academic_ambition': return !p.academic_ambition ? 'ambition' : null;
      case 'collaboration_preference': return !p.collaboration_preference ? 'collaboration' : null;
      case 'meeting_formats': return !p.meeting_formats?.length ? 'formats' : null;
      case 'campuses': return this.physical && !p.campuses?.length ? 'campuses' : null;
      case 'capacity':
        return !integer(p.min_capacity, 2) || !integer(p.max_capacity, 2) ? 'capacity' :
          p.max_capacity < p.min_capacity ? 'capacityOrder' : null;
      case 'duration':
        return !integer(p.min_session_duration, 1, 1440) || !integer(p.max_session_duration, 1, 1440) ? 'duration' :
          p.max_session_duration < p.min_session_duration ? 'durationOrder' : null;
      default: return null;
    }
  }

  protected slotError(index: number): string | null {
    if (!this.submitted) return null;
    const slots = this.payload.availability;
    const slot = slots[index];
    const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (!time.test(slot.available_from) || !time.test(slot.available_until)) return 'time';
    if (slot.available_from >= slot.available_until) return 'timeOrder';
    if (slots.some((other, i) => i < index && other.weekday === slot.weekday &&
      other.available_from === slot.available_from && other.available_until === slot.available_until)) return 'duplicate';
    return null;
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
