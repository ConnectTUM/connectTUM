import { Component, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { Weekday, StudyGroupCreate } from '../../../groups/data-access/group.models';

import { ACADEMIC_AMBITIONS, COLLABORATION_PREFERENCES, MEETING_FORMATS, STUDY_OBJECTIVES, AcademicAmbition, CollaborationPreference, MeetingFormat, StudyObjective } from '../../../groups/data-access/study-preferences.models';

/**
 * Collects a course name, study objectives, ambition, collaboration preference
 * and one weekly meeting for direct study-group creation. In-person and hybrid
 * meetings require campus text. Course code and description are optional.
 * The parent owns the dialog, write and recovery state.
 */
@Component({
  selector: 'app-study-group-create',
  imports: [ReactiveFormsModule, TranslocoDirective, ButtonModule, InputTextModule],
  templateUrl: './study-group-create.html',
  styleUrl: './study-group-create.scss',
})
export class StudyGroupCreateForm {
  readonly busy = input(false);
  /** Prevent another submission in a dialog with an uncertain write outcome. */
  readonly blocked = input(false);
  /** Normalized study-group creation body for the parent to submit. */
  readonly createRequested = output<StudyGroupCreate>();
  protected readonly objectives = STUDY_OBJECTIVES;
  protected readonly ambitions = ACADEMIC_AMBITIONS;
  protected readonly collaborations = COLLABORATION_PREFERENCES;
  protected readonly formats = MEETING_FORMATS;
  protected readonly weekdays: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];
  private readonly fb = inject(NonNullableFormBuilder);
  /** Empty text and choices, a Monday meeting with unset times, and capacity for four. */
  protected readonly form = this.fb.group({
    course_name: ['', [Validators.required, Validators.maxLength(150)]],
    course_code: ['', Validators.maxLength(50)],
    study_objectives: this.fb.control<StudyObjective[]>([], Validators.required),
    academic_ambition: this.fb.control<AcademicAmbition | ''>('', Validators.required),
    collaboration_preference: this.fb.control<CollaborationPreference | ''>('', Validators.required),
    meeting_format: this.fb.control<MeetingFormat | ''>('', Validators.required),
    // Campus stays in the draft when the format hides it. Submission applies the format dependency.
    campus: ['', Validators.maxLength(50)],
    weekday: this.fb.control<Weekday>(1, Validators.required),
    start_time: ['', [Validators.required, Validators.pattern(/^([01]\d|2[0-3]):[0-5]\d$/)]],
    end_time: ['', [Validators.required, Validators.pattern(/^([01]\d|2[0-3]):[0-5]\d$/)]],
    max_members: [4, [Validators.required, Validators.min(2)]],
    description: [''],
  });
  protected invalidSubmission = false;

  /** Maintain unique objective selections from the checkbox controls. */
  protected toggleObjective(objective: StudyObjective, event: Event): void {
    const control = this.form.controls.study_objectives;
    const checked = (event.target as HTMLInputElement).checked;
    control.setValue(checked ? [...new Set([...control.value, objective])] : control.value.filter(value => value !== objective));
    control.markAsTouched();
  }

  /**
   * Check required choices, the physical campus dependency, one ordered
   * local HH:mm meeting and integer capacity from two through the storage
   * integer limit. The backend revalidates the body, including uniqueness
   * of objectives, and accepts local times with seconds. The creation schema
   * checks the capacity minimum, while this form also checks the storage maximum.
   */
  protected submit(): void {
    if (this.busy() || this.blocked()) return;
    this.form.markAllAsTouched();
    const { academic_ambition, collaboration_preference, meeting_format, campus, ...value } = this.form.getRawValue();
    this.invalidSubmission = this.form.invalid || !value.course_name.trim() ||
      !academic_ambition || !this.ambitions.includes(academic_ambition) ||
      !collaboration_preference || !this.collaborations.includes(collaboration_preference) ||
      !meeting_format || !this.formats.includes(meeting_format) ||
      !value.study_objectives.length || value.study_objectives.some(objective => !this.objectives.includes(objective)) ||
      (meeting_format !== 'online' && !campus.trim()) ||
      !this.weekdays.includes(value.weekday) || !Number.isSafeInteger(value.max_members) ||
      value.max_members > 2147483647 || value.end_time <= value.start_time;
    if (this.invalidSubmission || !academic_ambition || !collaboration_preference || !meeting_format) return;
    // Send null for blank optional text and explicitly clear campus on an online listing.
    const common = { ...value, type: 'study' as const, academic_ambition, collaboration_preference,
      course_name: value.course_name.trim(), course_code: value.course_code.trim() || null,
      description: value.description.trim() || null };
    this.createRequested.emit(meeting_format === 'online'
      ? { ...common, meeting_format, campus: null }
      : { ...common, meeting_format, campus: campus.trim() });
  }
}
