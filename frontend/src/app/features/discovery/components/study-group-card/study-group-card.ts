import { campusLabelKey } from '../../../../shared/utils/campus-label';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { GroupResponse } from '../../../groups/data-access/group.models';

@Component({
  selector: 'app-study-group-card',
  imports: [TranslocoDirective, ButtonModule],
  templateUrl: './study-group-card.html',
  styleUrl: './study-group-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class StudyGroupCard {
  protected readonly campusLabelKey = campusLabelKey;
  readonly group = input.required<GroupResponse>();
  readonly joining = input(false);
  readonly joinDisabled = input(false);
  readonly detailsDisabled = input(false);
  readonly expanded = input(false);
  readonly showMembershipBadge = input(true);
  readonly viewDetails = output<string>();
  readonly joinGroup = output<string>();

  protected readonly full = computed(() => this.group().member_count >= this.group().max_members);
  protected readonly weekdayKey = computed(() => {
    const day = this.group().weekday;
    return day !== null && Number.isInteger(day) && day >= 1 && day <= 7
      ? `studyGroups.weekdays.${day}`
      : 'studyGroups.unavailable';
  });

  protected formatTime(value: string): string {
    return value.slice(0, 5);
  }

  protected requestJoin(): void {
    if (!this.group().is_member && !this.full() && !this.joinDisabled() && !this.joining()) {
      this.joinGroup.emit(this.group().id);
    }
  }
}
