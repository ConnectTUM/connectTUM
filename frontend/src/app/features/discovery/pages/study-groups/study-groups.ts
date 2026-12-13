import { Component, DestroyRef, Injector, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { Subscription } from 'rxjs';
import { GroupResponse } from '../../../groups/data-access/group.models';
import { StudyGroupCard } from '../../components/study-group-card/study-group-card';
import { StudyGroupSearch } from '../../components/study-group-search/study-group-search';
import { StudyGroupSearchService, StudySearchCriteria } from '../../data-access/study-group-search.service';

type SearchState =
  | { status: 'idle' | 'loading' | 'error' }
  | { status: 'success'; groups: GroupResponse[] };

@Component({
  imports: [TranslocoDirective, ButtonModule, StudyGroupSearch, StudyGroupCard],
  selector: 'app-study-groups',
  styleUrl: './study-groups.scss',
  templateUrl: './study-groups.html',
})
export class StudyGroups {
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
    if (this.lastCriteria) this.search(this.lastCriteria);
  }
}
