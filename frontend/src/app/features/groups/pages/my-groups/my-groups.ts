import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { forkJoin, Subscription } from 'rxjs';
import { DialogModule } from 'primeng/dialog';
import { ButtonModule } from 'primeng/button';
import { StudyGroupCard } from '../../../discovery/components/study-group-card/study-group-card';
import { GroupApiService } from '../../data-access/group-api.service';
import { GroupMemberResponse, GroupResponse, GroupType } from '../../data-access/group.models';

/** Local view of the caller's memberships. `all` includes both group types. */
type Category = 'all' | GroupType;

/**
 * Owns the membership list, category, detail dialog and leave state for one
 * `/groups` page instance. The route guards and shared authenticated HTTP
 * pipeline handle access and request session ownership. These signals have
 * no user or session-generation key and do not reset on same-user session
 * recovery if the instance stays mounted. All request subscriptions end when
 * Angular destroys the page.
 *
 * Completed matching requests and `match_completed` notifications link to
 * this list without selecting a group ID. Mutual acceptance creates a study
 * group with both participants as members. The page reads those memberships
 * through the same endpoint as memberships from direct creation or joining.
 * Completion records the matching outcome. A former member's list omits the
 * group, even if it still exists for others. Deleting the group clears the
 * proposal's result reference while preserving completion history. This page
 * has no result-specific missing-group notice. Following a completion link
 * while already on `/groups` does not trigger a reload.
 */
@Component({
  imports: [TranslocoDirective, RouterLink, ButtonModule, StudyGroupCard, DialogModule],
  selector: 'app-my-groups',
  styleUrl: './my-groups.scss',
  templateUrl: './my-groups.html',
})
export class MyGroups implements OnInit {
  private readonly api = inject(GroupApiService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly categories: readonly Category[] = ['all', 'study', 'language'];
  protected readonly category = signal<Category>('all');
  /** Latest membership list in server order, with confirmed leaves removed locally. */
  protected readonly groups = signal<GroupResponse[]>([]);
  /** The template shows loading or retry on error and renders cards only after success. */
  protected readonly status = signal<'idle' | 'loading' | 'success' | 'error'>('idle');
  /** Filter by type without issuing a request, preserving the order of the list. */
  protected readonly visibleGroups = computed(() => {
    const category = this.category();
    return this.groups().filter(group => category === 'all' || group.type === category);
  });

  /**
   * Fresh listing for the dialog. Study rows use StudyGroupCard in the grid
   * and its expanded view in the dialog, with the membership badge hidden.
   * The card localizes known campuses, displays custom campus text as supplied,
   * and shows the weekly day and local times without timezone conversion.
   * It shows occupancy against capacity, including a full indicator. Language
   * rows show the language, offered and desired levels, description and counts
   * through the page template. The linked language discovery page is a placeholder.
   */
  protected readonly selected = signal<GroupResponse | null>(null);
  /**
   * Retain the member response for the current dialog. The API supplies
   * membership, group and user IDs plus join times. The template uses the
   * listing's count and never renders these rows or member names.
   */
  protected readonly members = signal<GroupMemberResponse[]>([]);
  protected readonly detailsOpen = signal(false);
  protected readonly detailsLoading = signal(false);
  protected readonly detailsError = signal(false);
  /** Reveal confirmation in the same dialog. Cancel restores the initial Leave action. */
  protected readonly confirming = signal(false);
  protected readonly leaving = signal(false);
  /** Page-level mutation alert that survives a list reload and clears on the next leave attempt. */
  protected readonly leaveError = signal(false);
  private detailsRequest?: Subscription;

  /**
   * Handle the study card's detail event or the language row's button by ID.
   * The page owns detail retrieval and the leave action. Each open replaces
   * any in-flight detail read and fetches the listing and member rows in
   * parallel. `forkJoin` waits for both responses, which can reflect different
   * points in time. Either read can fail the dialog, including a 404 for a
   * deleted group. That error path leaves the list alone. Close and reopen to retry.
   */
  protected openDetails(id: string): void {
    if (this.leaving()) return;
    this.detailsRequest?.unsubscribe();
    this.selected.set(null);
    this.members.set([]);
    this.detailsOpen.set(true);
    this.detailsLoading.set(true);
    this.detailsError.set(false);
    this.confirming.set(false);
    this.detailsRequest = forkJoin({ group: this.api.getGroup(id), members: this.api.getGroupMembers(id) })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: ({ group, members }) => {
          this.detailsLoading.set(false);
          if (!group.is_member) {
            // The list can outlive a membership. Request a reload and withhold the leave action.
            this.detailsError.set(true);
            this.loadGroups();
            return;
          }
          this.selected.set(group);
          this.members.set(members);
        },
        error: () => {
          this.detailsLoading.set(false);
          this.detailsError.set(true);
        },
      });
  }

  /** Cancel pending detail reads and discard selection and confirmation on close. */
  protected closeDetails(): void {
    if (this.leaving()) return;
    this.detailsRequest?.unsubscribe();
    this.detailsOpen.set(false);
    this.confirming.set(false);
    this.selected.set(null);
    this.members.set([]);
  }

  /**
   * Submit DELETE `/groups/{id}/members/me` through GroupApiService after
   * confirmation. While pending, the confirm button shows loading and the
   * dialog disables confirmation, cancellation and dismissal. The handler also
   * rejects repeat submissions. The backend authorizes the caller, locks the
   * group row against concurrent joins and leaves, and commits the removal
   * with any empty-group deletion.
   * Either response closes the dialog and requests a list reload. Details
   * load again only on the next open. A request can still commit after page
   * teardown ends response handling.
   */
  protected leave(): void {
    const group = this.selected();
    if (!group?.is_member || !this.confirming() || this.leaving()) return;
    this.leaving.set(true);
    this.leaveError.set(false);
    this.api.leaveGroup(group.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.leaving.set(false);
        // Remove the row after acknowledgement, then discard details and reconcile the list.
        this.groups.update(groups => groups.filter(item => item.id !== group.id));
        this.closeDetails();
        this.loadGroups();
      },
      error: () => {
        this.leaving.set(false);
        // An error can follow a committed removal. Request a list read to check membership.
        this.closeDetails();
        this.leaveError.set(true);
        this.loadGroups();
      },
    });
  }

  /** Fetch the caller's memberships when Angular initializes the page instance. */
  ngOnInit(): void {
    this.loadGroups();
  }

  /**
   * Read `/groups/me` on entry, list-error retry and membership reconciliation.
   * The server returns all groups the caller belongs to, including full groups,
   * ordered by creation time descending and UUID ascending. The discovery
   * catalog uses separate endpoints and filters. This read is unpaginated and
   * replaces the snapshot on success. A successful empty category offers
   * discovery links, with different copy when the whole membership list is empty.
   *
   * Further load calls return immediately during a pending read and queue no reload.
   * The page has no polling or refresh control for a successful list.
   */
  protected loadGroups(): void {
    if (this.status() === 'loading') return;
    this.status.set('loading');
    this.api.getMyGroups().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: groups => {
        // The server already selects memberships. Keep only entries marked as joined.
        this.groups.set(groups.filter(group => group.is_member));
        this.status.set('success');
      },
      error: () => this.status.set('error'),
    });
  }
}
