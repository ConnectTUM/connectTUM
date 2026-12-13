import { Component, DestroyRef, Injector, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { InputTextModule } from 'primeng/inputtext';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { Subscription } from 'rxjs';
import { AcademicGoal, GroupBrowse, GroupResponse, Weekday } from '../../../groups/data-access/group.models';
import { GroupApiService } from '../../../groups/data-access/group-api.service';
import { StudyGroupCard } from '../../components/study-group-card/study-group-card';
import { StudyGroupSearch } from '../../components/study-group-search/study-group-search';
import { StudyGroupSearchService, StudySearchCriteria } from '../../data-access/study-group-search.service';

type SearchState =
  | { status: 'idle' | 'loading' | 'error' }
  | { status: 'success'; groups: GroupResponse[] };

@Component({
  imports: [TranslocoDirective, ButtonModule, FormsModule, InputTextModule, StudyGroupSearch, StudyGroupCard],
  selector: 'app-study-groups',
  styleUrl: './study-groups.scss',
  templateUrl: './study-groups.html',
})
export class StudyGroups implements OnInit {
  protected readonly browsingEnabled = inject(ActivatedRoute, { optional: true })?.snapshot.queryParamMap.get('variant') === 'browse-and-search';
  protected readonly mode = signal<'browse' | 'search'>(this.browsingEnabled ? 'browse' : 'search');
  protected readonly goals: readonly AcademicGoal[] = ['pass', 'good_grades', 'get_help', 'study_and_socialize'];
  protected readonly weekdays: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];
  protected course = '';
  protected goal: AcademicGoal | '' = '';
  protected weekday: Weekday | null = null;
  protected readonly more = signal(false);
  private readonly pageSize = 20;
  private filters: GroupBrowse = {};
  private offset = 0;
  private accumulated: GroupResponse[] = [];

  ngOnInit(): void {
    if (this.browsingEnabled) this.applyFilters();
  }

  protected selectMode(mode: 'browse' | 'search'): void {
    if (mode === this.mode()) return;
    this.request?.unsubscribe();
    this.mode.set(mode);
    this.state.set({ status: 'idle' });
    if (mode === 'browse') this.applyFilters();
  }

  protected applyFilters(): void {
    this.filters = { course: this.course.trim() || undefined, academic_goal: this.goal || undefined, weekday: this.weekday ?? undefined };
    this.offset = 0;
    this.accumulated = [];
    this.more.set(false);
    this.loadPage();
  }

  protected loadPage(): void {
    this.request?.unsubscribe();
    this.state.set({ status: 'loading' });
    this.request = this.injector.get(GroupApiService).browseGroups({ ...this.filters, limit: this.pageSize, offset: this.offset })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: groups => {
          this.offset += groups.length;
          this.accumulated = [...new Map([...this.accumulated, ...groups].map(group => [group.id, group])).values()];
          this.more.set(groups.length === this.pageSize);
          this.state.set({ status: 'success', groups: this.accumulated });
        },
        error: () => this.state.set({ status: 'error' }),
      });
  }

  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;
  private lastCriteria?: StudySearchCriteria;
  protected readonly state = signal<SearchState>({ status: 'idle' });

  protected search(criteria: StudySearchCriteria): void {
    this.request?.unsubscribe();
    this.lastCriteria = criteria;
    this.state.set({ status: 'loading' });
    this.request = this.injector.get(StudyGroupSearchService).search(criteria)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: groups => this.state.set({ status: 'success', groups }),
        error: () => this.state.set({ status: 'error' }),
      });
  }

  protected retry(): void {
    if (this.mode() === 'browse') this.loadPage();
    else if (this.lastCriteria) this.search(this.lastCriteria);
  }
}
