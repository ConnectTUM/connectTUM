import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { GroupApiService } from '../../../groups/data-access/group-api.service';
import { By } from '@angular/platform-browser';
import { of, Subject, throwError } from 'rxjs';
import { StudyGroupSearch } from '../../components/study-group-search/study-group-search';
import { StudyGroupSearchService, StudySearchCriteria } from '../../data-access/study-group-search.service';
import { GroupResponse } from '../../../groups/data-access/group.models';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { StudyGroups } from './study-groups';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';

describe('StudyGroups', () => {
  const search = vi.fn<StudyGroupSearchService['search']>();
  const criteria: StudySearchCriteria = { course: 'Algebra', academic_goal: 'pass', slots: [{ weekday: 1, available_from: '10:00', available_until: '12:00' }] };
  let component: StudyGroups;
  let fixture: ComponentFixture<StudyGroups>;

  beforeEach(async () => {
    search.mockReset();
    search.mockReturnValue(of([]));
    await TestBed.configureTestingModule({
      providers: [{ provide: StudyGroupSearchService, useValue: { search } }],
      imports: [
        StudyGroups,
        getTranslocoTestingModule()
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(StudyGroups);
    component = fixture.componentInstance;

    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should display the page title and description', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(element.querySelector('h1')?.textContent?.trim())
      .toBe('Study Groups');

    expect(element.querySelector('p')?.textContent?.trim())
      .toBe(
        'Discover study groups and learn together with fellow TUM students.'
      );
  });

  function requestSearch(): void {
    const form = fixture.debugElement.query(By.directive(StudyGroupSearch)).componentInstance as StudyGroupSearch;
    form.searchRequested.emit(criteria);
    fixture.detectChanges();
  }

  it('does not request groups initially', () => {
    expect(search).not.toHaveBeenCalled();
  });

  it('shows loading and empty results', () => {
    const response = new Subject<GroupResponse[]>();
    search.mockReturnValue(response);
    requestSearch();
    expect(fixture.nativeElement.textContent).toContain('Loading');
    response.next([]);
    response.complete();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No suitable study groups found');
  });

  it('shows an error and retries the same criteria', () => {
    search.mockReturnValueOnce(throwError(() => new Error('failed')));
    requestSearch();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('.results [role="alert"]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('.results button')?.click();
    fixture.detectChanges();
    expect(search).toHaveBeenCalledTimes(2);
    expect(search).toHaveBeenLastCalledWith(criteria);
    expect(root.textContent).toContain('No suitable study groups found');
  });
});


describe('StudyGroups browsing variant', () => {
  it('loads available groups immediately and allows guided search', async () => {
    const browseGroups = vi.fn().mockReturnValue(of([]));
    await TestBed.configureTestingModule({
      imports: [StudyGroups, getTranslocoTestingModule()],
      providers: [
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ variant: 'browse-and-search' }) } } },
        { provide: GroupApiService, useValue: { browseGroups } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(StudyGroups);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(browseGroups).toHaveBeenCalledExactlyOnceWith({ course: undefined, academic_goal: undefined, weekday: undefined, limit: 20, offset: 0 });
    const root: HTMLElement = fixture.nativeElement;
    expect(root.textContent).toContain('No available groups found');
    root.querySelectorAll<HTMLButtonElement>('.mode-actions button')[1].click();
    fixture.detectChanges();
    expect(fixture.debugElement.query(By.directive(StudyGroupSearch))).not.toBeNull();
  });
});
