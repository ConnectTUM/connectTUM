import { Component, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { Weekday, StudyGroupCreate } from '../../../groups/data-access/group.models';

import { ACADEMIC_AMBITIONS, COLLABORATION_PREFERENCES, MEETING_FORMATS, STUDY_OBJECTIVES, AcademicAmbition, CollaborationPreference, MeetingFormat, StudyObjective } from '../../../groups/data-access/study-preferences.models';

@Component({
  selector: 'app-study-group-create',
  imports: [ReactiveFormsModule, TranslocoDirective, ButtonModule, InputTextModule],
  templateUrl: './study-group-create.html',
  styleUrl: './study-group-create.scss',
})
export class StudyGroupCreateForm {
  readonly busy = input(false);
  readonly blocked = input(false);
  readonly createRequested = output<StudyGroupCreate>();
  protected readonly objectives = STUDY_OBJECTIVES;
  protected readonly ambitions = ACADEMIC_AMBITIONS;
  protected readonly collaborations = COLLABORATION_PREFERENCES;
  protected readonly formats = MEETING_FORMATS;
  protected readonly weekdays: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({
    course_name: ['', [Validators.required, Validators.maxLength(150)]],
    course_code: ['', Validators.maxLength(50)],
    study_objectives: this.fb.control<StudyObjective[]>([], Validators.required),
    academic_ambition: this.fb.control<AcademicAmbition | ''>('', Validators.required),
    collaboration_preference: this.fb.control<CollaborationPreference | ''>('', Validators.required),
    meeting_format: this.fb.control<MeetingFormat | ''>('', Validators.required),
    campus: ['', Validators.maxLength(50)],
    weekday: this.fb.control<Weekday>(1, Validators.required),
    start_time: ['', [Validators.required, Validators.pattern(/^([01]\d|2[0-3]):[0-5]\d$/)]],
    end_time: ['', [Validators.required, Validators.pattern(/^([01]\d|2[0-3]):[0-5]\d$/)]],
    max_members: [4, [Validators.required, Validators.min(2)]],
    description: [''],
  });
  protected invalidSubmission = false;

  protected toggleObjective(objective: StudyObjective, event: Event): void {
    const control = this.form.controls.study_objectives;
    const checked = (event.target as HTMLInputElement).checked;
    control.setValue(checked ? [...new Set([...control.value, objective])] : control.value.filter(value => value !== objective));
    control.markAsTouched();
  }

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
    const common = { ...value, type: 'study' as const, academic_ambition, collaboration_preference,
      course_name: value.course_name.trim(), course_code: value.course_code.trim() || null,
      description: value.description.trim() || null };
    this.createRequested.emit(meeting_format === 'online'
      ? { ...common, meeting_format, campus: null }
      : { ...common, meeting_format, campus: campus.trim() });
  }
}
