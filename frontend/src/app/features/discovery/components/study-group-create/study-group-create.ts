import { Component, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { AcademicGoal, StudyGroupCreate, Weekday } from '../../../groups/data-access/group.models';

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
  protected readonly goals: readonly AcademicGoal[] = ['pass', 'good_grades', 'get_help', 'study_and_socialize'];
  protected readonly weekdays: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly form = this.fb.group({
    course_name: ['', [Validators.required, Validators.maxLength(150)]],
    course_code: ['', Validators.maxLength(50)],
    academic_goal: this.fb.control<AcademicGoal | ''>('', Validators.required),
    weekday: this.fb.control<Weekday>(1, Validators.required),
    start_time: ['', [Validators.required, Validators.pattern(/^([01]\d|2[0-3]):[0-5]\d$/)]],
    end_time: ['', [Validators.required, Validators.pattern(/^([01]\d|2[0-3]):[0-5]\d$/)]],
    max_members: [4, [Validators.required, Validators.min(2)]],
    description: [''],
  });
  protected invalidSubmission = false;

  protected submit(): void {
    if (this.busy() || this.blocked()) return;
    this.form.markAllAsTouched();
    const value = this.form.getRawValue();
    const goal = value.academic_goal;
    this.invalidSubmission = this.form.invalid || !value.course_name.trim() || !goal || !this.goals.includes(goal) ||
      !this.weekdays.includes(value.weekday) || !Number.isSafeInteger(value.max_members) ||
      value.end_time <= value.start_time;
    if (this.invalidSubmission || !goal) return;
    this.createRequested.emit({ ...value, type: 'study', academic_goal: goal,
      course_name: value.course_name.trim(), course_code: value.course_code.trim() || null,
      description: value.description.trim() || null });
  }
}
