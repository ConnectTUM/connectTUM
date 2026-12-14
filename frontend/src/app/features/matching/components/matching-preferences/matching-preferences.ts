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

/**
 * Collects one full automatic matching request in a reactive form. The
 * page supplies saved preferences and the busy state, and owns submission
 * through MatchingStateService. The payload describes acceptable conditions
 * for a study partner. The backend evaluates compatibility with other users.
 */
@Component({
  selector: 'app-matching-preferences',
  imports: [ReactiveFormsModule, TranslocoDirective, ButtonModule, InputTextModule, MultiSelectModule],
  templateUrl: './matching-preferences.html',
  styleUrl: './matching-preferences.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MatchingPreferences {
  private readonly fb = inject(NonNullableFormBuilder);
  /** A non-null saved snapshot replaces the current form values. Null leaves them as they are. */
  readonly initialPreferences = input<MatchingRequestUpsert | null>(null);
  /** Disables form controls and actions during a mutation or while the page requires reconciliation. */
  readonly busy = input(false);
  /** Emits a locally validated payload. The component makes no HTTP requests. */
  readonly preferencesSubmitted = output<MatchingRequestUpsert>();
  protected readonly objectives = [...STUDY_OBJECTIVES];
  protected readonly formats = [...MEETING_FORMATS];
  protected readonly ambitions = ACADEMIC_AMBITIONS;
  protected readonly collaborations = COLLABORATION_PREFERENCES;
  /** Campus choices offered by the picker. The API also supports normalized custom locations. */
  protected readonly campuses = ['munich', 'garching', 'weihenstephan', 'straubing', 'heilbronn'];
  protected readonly weekdays: Weekday[] = [1, 2, 3, 4, 5, 6, 7];
  protected submitted = false;
  /**
   * Start with blank course and study choices, capacity 2–5, a duration of
   * 60–120 minutes and one Monday window with empty time bounds. The user
   * can select several study objectives and acceptable meeting formats,
   * with one choice each for ambition and preferred collaboration role.
   */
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
      // Reuse controls by index and resize to replace the entire slot list.
      // Saved values can overwrite a dirty draft and reset submission feedback.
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

  /** Load saved wall times into minute-granularity controls, dropping seconds without rounding or time zone conversion. */
  private minuteTime(value: string): string {
    return value.slice(0, 5);
  }

  /**
   * Return translated-message keys for common field errors after an attempted
   * submission. Range checks use whole members and minutes and allow equal bounds.
   * The payload guard handles additional invalid input through the form-level alert.
   */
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

  /**
   * Report minute-format or same-day ordering errors, or flag a repeated
   * weekday and time pair on its later row. Overlapping ranges with different
   * bounds are allowed. The payload guard also accepts second-precision times.
   */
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

  /** Show campus choices when any in-person or hybrid meeting is acceptable. */
  protected get physical(): boolean {
    return (this.form.controls.meeting_formats.value ?? []).some(format => format !== 'online');
  }

  /** Add an alternative weekly window, up to 28 rows. */
  protected addSlot(): void {
    if (!this.busy() && this.form.controls.availability.length < 28) {
      this.form.controls.availability.push(this.newSlot());
    }
  }

  /** Keep at least one availability window in the form. */
  protected removeSlot(index: number): void {
    if (!this.busy() && this.form.controls.availability.length > 1) {
      this.form.controls.availability.removeAt(index);
    }
  }

  /**
   * Trim the display course and emit no campuses for an online-only request
   * while keeping any campus selections in the form. The backend removes
   * internal whitespace and lowercases the course to derive its lookup key.
   * It also canonicalizes campuses and enforces a lower capacity ceiling than
   * the client's safe-integer limit.
   */
  protected get payload() {
    const value = this.form.getRawValue();
    return { ...value, course: value.course.trim(), campuses: this.physical ? value.campuses : [] };
  }

  /** Use the payload guard for the post-submit summary, independently of Angular control validity. */
  protected get valid(): boolean {
    return isMatchingRequestUpsert(this.payload);
  }

  /**
   * Keep the submit button available for validation feedback unless busy.
   * Mark the form touched and emit only a payload that passes the shared guard.
   */
  protected submit(): void {
    if (this.busy()) return;
    this.submitted = true;
    this.form.markAllAsTouched();
    const payload = this.payload;
    if (isMatchingRequestUpsert(payload)) this.preferencesSubmitted.emit(payload);
  }
}
