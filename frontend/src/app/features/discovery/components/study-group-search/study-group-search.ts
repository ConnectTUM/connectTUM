import { StudyObjective, STUDY_OBJECTIVES, AcademicAmbition, ACADEMIC_AMBITIONS, CollaborationPreference, COLLABORATION_PREFERENCES, MeetingFormat, MEETING_FORMATS } from '../../../groups/data-access/study-preferences.models';
import { ChangeDetectionStrategy, Component, effect, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { MultiSelectModule } from 'primeng/multiselect';
import { InputTextModule } from 'primeng/inputtext';
import { Weekday } from '../../../groups/data-access/group.models';
import { StudySearchCriteria } from '../../data-access/study-group-search.service';

@Component({
  selector: 'app-study-group-search',
  imports: [MultiSelectModule, ReactiveFormsModule, TranslocoDirective, ButtonModule, InputTextModule],
  templateUrl: './study-group-search.html',
  styleUrl: './study-group-search.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudyGroupSearch {
  private readonly fb = inject(NonNullableFormBuilder);
  readonly busy = input(false);
  readonly searchRequested = output<StudySearchCriteria>();
  protected readonly objectives = [...STUDY_OBJECTIVES];
  protected submitted = false;
  protected readonly ACADEMIC_AMBITIONS = ACADEMIC_AMBITIONS;
  protected readonly COLLABORATION_PREFERENCES = COLLABORATION_PREFERENCES;
  protected readonly MEETING_FORMATS = MEETING_FORMATS;

  protected readonly weekdays: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];
  protected readonly maxSlots = 7;
  protected readonly form = this.fb.group({
    course: ['', [Validators.required, Validators.maxLength(150)]],
    study_objectives: this.fb.control<StudyObjective[]>([], Validators.required),
    academic_ambition: this.fb.control<AcademicAmbition | ''>(''),
    collaboration_preference: this.fb.control<CollaborationPreference | ''>(''),
    meeting_format: this.fb.control<MeetingFormat | ''>(''),
    campus: ['', Validators.maxLength(50)],
    slots: this.fb.array([this.newSlot()]),
  });

  constructor() {
    effect(() => {
      const control = this.form.controls.study_objectives;
      if (this.busy()) {
        control.disable({ emitEvent: false });
      } else {
        control.enable({ emitEvent: false });
      }
    });
  }

  private newSlot() {
    const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    return this.fb.group({
      weekday: this.fb.control<Weekday>(1, Validators.required),
      available_from: ['', [Validators.required, Validators.pattern(time)]],
      available_until: ['', [Validators.required, Validators.pattern(time)]],
    }, { validators: control => {
      const { available_from, available_until } = control.value;
      return available_from && available_until && available_from >= available_until ? { timeOrder: true } : null;
    } });
  }

  protected addSlot(): void {
    if (!this.busy() && this.form.controls.slots.length < this.maxSlots) {
      this.form.controls.slots.push(this.newSlot());
    }
  }

  protected removeSlot(index: number): void {
    if (!this.busy() && this.form.controls.slots.length > 1) this.form.controls.slots.removeAt(index);
  }

  protected submit(): void {
    if (this.busy()) return;
    this.form.controls.course.setValue(this.form.controls.course.value.trim());
    this.submitted = true;
    this.form.markAllAsTouched();
    const value = this.form.getRawValue();
    if (this.form.invalid) return;
    this.searchRequested.emit({ course: value.course, slots: value.slots, study_objectives: value.study_objectives,
      ...(value.academic_ambition ? { academic_ambition: value.academic_ambition } : {}),
      ...(value.collaboration_preference ? { collaboration_preference: value.collaboration_preference } : {}),
      ...(value.meeting_format ? { meeting_format: value.meeting_format } : {}),
      ...(value.meeting_format !== 'online' && value.campus.trim() ? { campus: value.campus.trim() } : {}),
    });
  }
}
