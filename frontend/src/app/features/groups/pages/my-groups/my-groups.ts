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

type Category = 'all' | GroupType;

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
  protected readonly groups = signal<GroupResponse[]>([]);
  protected readonly status = signal<'idle' | 'loading' | 'success' | 'error'>('idle');
  protected readonly visibleGroups = computed(() => {
    const category = this.category();
    return this.groups().filter(group => category === 'all' || group.type === category);
  });

  protected readonly selected = signal<GroupResponse | null>(null);
  protected readonly members = signal<GroupMemberResponse[]>([]);
  protected readonly detailsOpen = signal(false);
  protected readonly detailsLoading = signal(false);
  protected readonly detailsError = signal(false);
  protected readonly confirming = signal(false);
  protected readonly leaving = signal(false);
  protected readonly leaveError = signal(false);
  private detailsRequest?: Subscription;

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

  protected closeDetails(): void {
    if (this.leaving()) return;
    this.detailsRequest?.unsubscribe();
    this.detailsOpen.set(false);
    this.confirming.set(false);
    this.selected.set(null);
    this.members.set([]);
  }

  protected leave(): void {
    const group = this.selected();
    if (!group?.is_member || !this.confirming() || this.leaving()) return;
    this.leaving.set(true);
    this.leaveError.set(false);
    this.api.leaveGroup(group.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.leaving.set(false);
        this.groups.update(groups => groups.filter(item => item.id !== group.id));
        this.closeDetails();
        this.loadGroups();
      },
      error: () => {
        this.leaving.set(false);
        this.closeDetails();
        this.leaveError.set(true);
        this.loadGroups();
      },
    });
  }

  ngOnInit(): void {
    this.loadGroups();
  }

  protected loadGroups(): void {
    if (this.status() === 'loading') return;
    this.status.set('loading');
    this.api.getMyGroups().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: groups => {
        this.groups.set(groups.filter(group => group.is_member));
        this.status.set('success');
      },
      error: () => this.status.set('error'),
    });
  }
}
