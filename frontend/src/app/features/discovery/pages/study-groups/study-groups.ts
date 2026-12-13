import { StudyObjective, STUDY_OBJECTIVES, AcademicAmbition, ACADEMIC_AMBITIONS, CollaborationPreference, COLLABORATION_PREFERENCES, MeetingFormat, MEETING_FORMATS } from '../../../groups/data-access/study-preferences.models';
import { StudyGroupCreate, GroupBrowse, GroupResponse, Weekday } from '../../../groups/data-access/group.models';
import { HttpErrorResponse } from '@angular/common/http';
import { DialogModule } from 'primeng/dialog';
import { Component, DestroyRef, Injector, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MultiSelectModule } from 'primeng/multiselect';
import { InputTextModule } from 'primeng/inputtext';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { Subscription } from 'rxjs';
import { GroupApiService } from '../../../groups/data-access/group-api.service';
import { StudyGroupCard } from '../../components/study-group-card/study-group-card';
import { StudyGroupSearch } from '../../components/study-group-search/study-group-search';
import { StudyGroupSearchService, StudySearchCriteria } from '../../data-access/study-group-search.service';

import { StudyDiscoveryVariantService } from '../../data-access/study-discovery-variant.service';
import { StudyGroupCreateForm } from '../../components/study-group-create/study-group-create';

type SearchState =
  | { status: 'idle' | 'loading' | 'error' }
  | { status: 'success'; groups: GroupResponse[] };

@Component({
  imports: [RouterLink, MultiSelectModule, StudyGroupCreateForm, DialogModule, TranslocoDirective, ButtonModule, FormsModule, InputTextModule, StudyGroupSearch, StudyGroupCard],
  selector: 'app-study-groups',
  styleUrl: './study-groups.scss',
  templateUrl: './study-groups.html',
})
export class StudyGroups implements OnInit {
  private readonly route = inject(ActivatedRoute, { optional: true });
  private readonly variants = inject(StudyDiscoveryVariantService);
  protected readonly browsingEnabled = signal(this.variants.resolve(this.route?.snapshot.queryParamMap.get('variant')) === 'browse-and-search');
  protected readonly mode = signal<'browse' | 'search'>(this.browsingEnabled() ? 'browse' : 'search');
  private pendingVariant?: boolean;
  protected readonly objectives = [...STUDY_OBJECTIVES];
  protected readonly ACADEMIC_AMBITIONS = ACADEMIC_AMBITIONS;
  protected readonly COLLABORATION_PREFERENCES = COLLABORATION_PREFERENCES;
  protected readonly MEETING_FORMATS = MEETING_FORMATS;

  protected readonly weekdays: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];
  protected course = '';
  protected objectivesSelected: StudyObjective[] = [];
  protected academic_ambition: AcademicAmbition | '' = '';
  protected collaboration_preference: CollaborationPreference | '' = '';
  protected meeting_format: MeetingFormat | '' = '';
  protected campus = '';
  protected weekday: Weekday | null = null;
  protected readonly more = signal(false);
  private readonly pageSize = 20;
  private filters: GroupBrowse = {};
  protected readonly filtersOpen = signal(false);
  private readonly appliedFilterCount = signal(0);
  protected readonly activeFilterCount = computed(() => this.appliedFilterCount());

  protected clearFilters(): void {
    if (this.joiningId() || this.creating()) return;
    this.course = '';
    this.objectivesSelected = [];
    this.academic_ambition = '';
    this.collaboration_preference = '';
    this.meeting_format = '';
    this.campus = '';
    this.weekday = null;
    this.applyFilters();
  }

  private offset = 0;
  private accumulated: GroupResponse[] = [];

  ngOnInit(): void {
    if (this.browsingEnabled()) this.applyFilters();
    this.route?.queryParamMap?.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      this.pendingVariant = this.variants.resolve(params.get('variant')) === 'browse-and-search';
      this.applyPendingVariant();
    });
  }

  private applyPendingVariant(): void {
    if (this.pendingVariant === undefined || this.joiningId() || this.creating()) return;
    const enabled = this.pendingVariant;
    this.pendingVariant = undefined;
    if (enabled === this.browsingEnabled()) return;
    this.browsingEnabled.set(enabled);
    this.closeCreate();
    this.closeDetails();
    this.request?.unsubscribe();
    this.lastCriteria = undefined;
    this.notice.set(null);
    this.mode.set(enabled ? 'browse' : 'search');
    this.state.set({ status: 'idle' });
    if (enabled) this.applyFilters();
  }

  protected readonly createOpen = signal(false);
  protected readonly creating = signal(false);
  protected readonly createError = signal<'rejected' | 'uncertain' | null>(null);

  protected openCreate(): void {
    if (this.joiningId() || this.creating()) return;
    this.closeDetails();
    this.notice.set(null);
    this.createError.set(null);
    this.createOpen.set(true);
  }

  protected closeCreate(): void {
    if (!this.creating()) this.createOpen.set(false);
  }

  protected createGroup(payload: StudyGroupCreate): void {
    if (this.creating() || this.joiningId() || !this.createOpen() || this.createError() === 'uncertain') return;
    this.creating.set(true);
    this.createError.set(null);
    this.injector.get(GroupApiService).createStudyGroup(payload)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.creating.set(false);
          this.closeCreate();
          this.notice.set({ key: 'studyGroups.creation.created', error: false });
          this.refreshDiscovery();
          this.applyPendingVariant();
        },
        error: (error: unknown) => {
          this.creating.set(false);
          this.createError.set(error instanceof HttpErrorResponse && error.status === 422 ? 'rejected' : 'uncertain');
          this.applyPendingVariant();
        },
      });
  }

  protected readonly selected = signal<GroupResponse | null>(null);
  protected readonly detailsOpen = signal(false);
  protected readonly detailsLoading = signal(false);
  protected readonly detailsError = signal(false);
  protected readonly joiningId = signal<string | null>(null);
  protected readonly notice = signal<{ key: string; error: boolean } | null>(null);
  private detailsRequest?: Subscription;

  protected openDetails(group: GroupResponse): void {
    if (this.joiningId() || this.creating()) return;
    this.detailsRequest?.unsubscribe();
    this.selected.set(group);
    this.detailsOpen.set(true);
    this.detailsLoading.set(true);
    this.detailsError.set(false);
    this.detailsRequest = this.injector.get(GroupApiService).getGroup(group.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: current => {
          this.selected.set(current);
          this.detailsLoading.set(false);
        },
        error: () => {
          this.detailsError.set(true);
          this.detailsLoading.set(false);
        },
      });
  }

  protected closeDetails(): void {
    this.detailsRequest?.unsubscribe();
    this.detailsOpen.set(false);
    this.selected.set(null);
    this.detailsLoading.set(false);
  }

  protected join(id: string): void {
    if (this.joiningId() || this.creating()) return;
    this.joiningId.set(id);
    this.notice.set(null);
    this.injector.get(GroupApiService).joinGroup(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.finishJoin('joined', false),
        error: (error: unknown) => {
          const detail = error instanceof HttpErrorResponse ? error.error?.detail : undefined;
          if (error instanceof HttpErrorResponse && error.status === 409 && detail === 'Already a member of the group') {
            this.finishJoin('alreadyMember', false);
          } else if (error instanceof HttpErrorResponse && error.status === 409 && detail === 'Group is full') {
            this.finishJoin('full', true);
          } else {
            this.finishJoin('error', true);
          }
        },
      });
  }

  private finishJoin(key: string, error: boolean): void {
    this.joiningId.set(null);
    this.notice.set({ key: 'studyGroups.membership.' + key, error });
    this.closeDetails();
    this.refreshDiscovery();
    this.applyPendingVariant();
  }

  private refreshDiscovery(): void {
    if (this.mode() === 'browse') {
      this.offset = 0;
      this.accumulated = [];
      this.more.set(false);
      this.loadPage();
    } else if (this.lastCriteria) {
      this.runSearch(this.lastCriteria);
    }
  }

  protected selectMode(mode: 'browse' | 'search'): void {
    if (this.joiningId() || this.creating() || mode === this.mode()) return;
    this.notice.set(null);
    this.closeDetails();
    this.request?.unsubscribe();
    this.mode.set(mode);
    this.state.set({ status: 'idle' });
    if (mode === 'browse') this.applyFilters();
  }

  protected applyFilters(): void {
    if (this.joiningId() || this.creating()) return;
    this.notice.set(null);
    this.filters = { course: this.course.trim() || undefined, study_objectives: this.objectivesSelected.length ? [...this.objectivesSelected] : undefined, academic_ambition: this.academic_ambition || undefined, collaboration_preference: this.collaboration_preference || undefined, meeting_format: this.meeting_format || undefined, campus: this.meeting_format !== 'online' ? this.campus.trim() || undefined : undefined, weekday: this.weekday ?? undefined };
    this.appliedFilterCount.set(Object.values(this.filters).filter(value => value !== undefined).length);
    this.offset = 0;
    this.accumulated = [];
    this.more.set(false);
    this.loadPage();
  }

  protected loadPage(): void {
    if (this.joiningId() || this.creating()) return;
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
    if (this.joiningId() || this.creating()) return;
    this.notice.set(null);
    this.runSearch(criteria);
  }

  private runSearch(criteria: StudySearchCriteria): void {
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
    if (this.joiningId() || this.creating()) return;
    if (this.mode() === 'browse') this.loadPage();
    else if (this.lastCriteria) this.runSearch(this.lastCriteria);
  }
}
