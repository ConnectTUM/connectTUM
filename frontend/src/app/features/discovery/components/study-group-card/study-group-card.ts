import { campusLabelKey } from '../../../../shared/utils/campus-label';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { GroupResponse } from '../../../groups/data-access/group.models';

/**
 * Presents a parent-supplied listing with its course, study preferences,
 * schedule, occupancy and description. Known campus identifiers use translated
 * labels, and custom campus text is displayed as supplied.
 *
 * The parent loads fresh details, handles joins and reconciles list state.
 * Leaving is a separate action in My Groups.
 */
@Component({
  selector: 'app-study-group-card',
  imports: [TranslocoDirective, ButtonModule],
  templateUrl: './study-group-card.html',
  styleUrl: './study-group-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class StudyGroupCard {
  protected readonly campusLabelKey = campusLabelKey;
  /** Caller-specific listing snapshot used for display and action availability. */
  readonly group = input.required<GroupResponse>();
  /** Show the pending state for this group's join. */
  readonly joining = input(false);
  /** Let the parent suspend joining during other work. */
  readonly joinDisabled = input(false);
  /** Let the parent suspend opening details independently of joining. */
  readonly detailsDisabled = input(false);
  /** Show the full description and omit the details button inside the dialog. */
  readonly expanded = input(false);
  /** Allow contexts that already show membership to suppress the badge. */
  readonly showMembershipBadge = input(true);
  /** ID of the listing for which the parent should fetch details. */
  readonly viewDetails = output<string>();
  /** ID of the listing the user asks the parent to join. */
  readonly joinGroup = output<string>();

  /** Occupancy from the snapshot can change before the server processes a join. */
  protected readonly full = computed(() => this.group().member_count >= this.group().max_members);
  protected readonly weekdayKey = computed(() => {
    const day = this.group().weekday;
    return day !== null && Number.isInteger(day) && day >= 1 && day <= 7
      ? `studyGroups.weekdays.${day}`
      : 'studyGroups.unavailable';
  });

  /** Display the hour and minute as supplied, without timezone conversion. */
  protected formatTime(value: string): string {
    return value.slice(0, 5);
  }

  /** Emit only for an available group and a nonmember, subject to the parent's pending flags. */
  protected requestJoin(): void {
    if (!this.group().is_member && !this.full() && !this.joinDisabled() && !this.joining()) {
      this.joinGroup.emit(this.group().id);
    }
  }
}
