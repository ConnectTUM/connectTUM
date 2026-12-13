import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { AcademicGoal, Weekday } from '../../../groups/data-access/group.models';
import { StudySearchCriteria } from '../../data-access/study-group-search.service';

@Component({
  selector: 'app-study-group-search',
  imports: [ReactiveFormsModule, TranslocoDirective, ButtonModule, InputTextModule],
  templateUrl: './study-group-search.html',
  styleUrl: './study-group-search.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudyGroupSearch {
  private readonly fb = inject(NonNullableFormBuilder);
  readonly busy = input(false);
  readonly searchRequested = output<StudySearchCriteria>();
  protected readonly goals: readonly AcademicGoal[] = ['pass', 'good_grades', 'get_help', 'study_and_socialize'];
  protected readonly weekdays: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];
  protected readonly maxSlots = 7;
  protected readonly form = this.fb.group({
    course: ['', [Validators.required, Validators.maxLength(150)]],
    academic_goal: this.fb.control<AcademicGoal | ''>('', Validators.required),
    slots: this.fb.array([this.newSlot()]),
  });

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
    this.form.markAllAsTouched();
    const value = this.form.getRawValue();
    if (this.form.invalid || !value.academic_goal) return;
    this.searchRequested.emit({ ...value, academic_goal: value.academic_goal });
  }
}
