/**
 * Exercises the discovery page’s guided and browse-first modes, result states
 * and group actions with service doubles. The fixtures control result data,
 * conflicts and mutation timing.
 */
import { provideRouter } from "@angular/router";
import { GroupResponse, StudyGroupCreate } from '../../../groups/data-access/group.models';
import { HttpErrorResponse } from "@angular/common/http";
import { StudyGroupCard } from "../../components/study-group-card/study-group-card";
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { GroupApiService } from '../../../groups/data-access/group-api.service';
import { By } from '@angular/platform-browser';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { StudyGroupSearch } from '../../components/study-group-search/study-group-search';
import { StudyGroupSearchService, StudySearchCriteria } from '../../data-access/study-group-search.service';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StudyGroups } from './study-groups';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';

const variantKey = 'connecttum.study-discovery-variant';
beforeEach(() => sessionStorage.removeItem(variantKey));
afterEach(() => sessionStorage.removeItem(variantKey));

describe('StudyGroups', () => {
  const search = vi.fn<StudyGroupSearchService['search']>();
  const criteria: StudySearchCriteria = { course: 'Algebra', study_objectives: ['exam_preparation'], slots: [{ weekday: 1, available_from: '10:00', available_until: '12:00' }] };
  let component: StudyGroups;
  let fixture: ComponentFixture<StudyGroups>;

  beforeEach(async () => {
    search.mockReset();
    search.mockReturnValue(of([]));
    await TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: StudyGroupSearchService, useValue: { search } }],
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

  it('should retain the accessible page title and creation action', () => {
    const element: HTMLElement = fixture.nativeElement;

    expect(element.querySelector('h1')?.textContent?.trim())
      .toBe('Study Groups');

    expect(element.querySelector('.header-action button')?.textContent?.trim())
      .toBe('Create study group');
    expect(element.querySelector('.discovery-header p')).toBeNull();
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
    const params = new BehaviorSubject(convertToParamMap({ variant: 'browse-and-search' }));
    await TestBed.configureTestingModule({
      imports: [StudyGroups, getTranslocoTestingModule()],
      providers: [provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: params.value }, queryParamMap: params } },
        { provide: GroupApiService, useValue: { browseGroups } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(StudyGroups);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(browseGroups).toHaveBeenCalledExactlyOnceWith({ course: undefined, study_objectives: undefined, academic_ambition: undefined, collaboration_preference: undefined, meeting_format: undefined, campus: undefined, weekday: undefined, limit: 20, offset: 0 });
    const root: HTMLElement = fixture.nativeElement;
    expect(root.textContent).toContain('There are no available study groups yet');
    root.querySelectorAll<HTMLButtonElement>('.mode-actions button')[1].click();
    fixture.detectChanges();
    expect(fixture.debugElement.query(By.directive(StudyGroupSearch))).not.toBeNull();
    params.next(convertToParamMap({ variant: 'guided-search' }));
    fixture.detectChanges();
    expect(root.querySelector('.mode-actions')).toBeNull();
    params.next(convertToParamMap({ variant: 'browse-and-search' }));
    fixture.detectChanges();
    expect(browseGroups).toHaveBeenCalledTimes(2);
  });
});

// Mock details and membership responses separately so the page can be checked for fresh detail
// retrieval, duplicate-join suppression and post-join search refresh.
describe('StudyGroups membership', () => {
  const group: GroupResponse = {
    id: 'group-1', type: 'study', course_name: 'Algebra', course_code: null,
    study_objectives: ['exam_preparation'], academic_ambition: 'balanced', collaboration_preference: 'peer_collaboration', meeting_format: 'online', campus: null, weekday: 1, start_time: '10:00:00', end_time: '12:00:00',
    member_count: 1, is_member: false, max_members: 5, description: 'Exercises', created_by: null,
    language: null, offered_level: null, desired_level: null,
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  };
  const criteria: StudySearchCriteria = { course: 'Algebra', study_objectives: ['exam_preparation'], slots: [{ weekday: 1, available_from: '10:00', available_until: '12:00' }] };
  const member = { id: 'member-1', group_id: group.id, user_id: 'user-1', joined_at: group.created_at };
  const search = vi.fn<StudyGroupSearchService['search']>();
  const joinGroup = vi.fn<GroupApiService['joinGroup']>();
  const getGroup = vi.fn<GroupApiService['getGroup']>();
  let fixture: ComponentFixture<StudyGroups>;
  const card = () => fixture.debugElement.query(By.directive(StudyGroupCard)).componentInstance as StudyGroupCard;
  beforeEach(async () => {
    search.mockReset().mockReturnValueOnce(of([group])).mockReturnValue(of([]));
    joinGroup.mockReset().mockReturnValue(of(member));
    getGroup.mockReset().mockReturnValue(of(group));
    await TestBed.configureTestingModule({
      imports: [StudyGroups, getTranslocoTestingModule()],
      providers: [provideRouter([]),
        { provide: GroupApiService, useValue: { joinGroup, getGroup } },
        { provide: StudyGroupSearchService, useValue: { search } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(StudyGroups);
    fixture.detectChanges();
    await fixture.whenStable();
    const form = fixture.debugElement.query(By.directive(StudyGroupSearch)).componentInstance as StudyGroupSearch;
    form.searchRequested.emit(criteria);
    fixture.detectChanges();
  });

  it('fetches current details', () => {
    card().viewDetails.emit(group.id);
    expect(getGroup).toHaveBeenCalledExactlyOnceWith(group.id);
  });

  it('confirms joining and refreshes the submitted search', () => {
    card().joinGroup.emit(group.id);
    fixture.detectChanges();
    expect(joinGroup).toHaveBeenCalledExactlyOnceWith(group.id);
    expect(search).toHaveBeenCalledTimes(2);
    expect(search).toHaveBeenLastCalledWith(criteria);
    expect(fixture.nativeElement.textContent).toContain('You joined the study group.');
  });

  it('prevents duplicate membership requests', () => {
    const pending = new Subject<typeof member>();
    joinGroup.mockReturnValue(pending);
    card().joinGroup.emit(group.id);
    card().joinGroup.emit(group.id);
    expect(joinGroup).toHaveBeenCalledTimes(1);
    pending.next(member);
    pending.complete();
  });

  it.each<[HttpErrorResponse, string]>([
    [new HttpErrorResponse({ status: 409, error: { detail: 'Group is full' } }), 'This group is full.'],
    [new HttpErrorResponse({ status: 409, error: { detail: 'Already a member of the group' } }), 'You are already a member of this group.'],
    [new HttpErrorResponse({ status: 0 }), 'Unable to confirm membership'],
  ])('reconciles discovery after a failed join (%s)', (error, message) => {
    joinGroup.mockReturnValue(throwError(() => error));
    card().joinGroup.emit(group.id);
    fixture.detectChanges();
    expect(search).toHaveBeenCalledTimes(2);
    expect(fixture.nativeElement.textContent).toContain(message);
  });
});

// Hold creation open for pending controls and inject distinct failure statuses for correction
// versus uncertain outcome. These cases test the page’s resubmission policy.
describe('StudyGroups creation', () => {
  const payload: StudyGroupCreate = { type: 'study', course_name: 'Algebra', study_objectives: ['exam_preparation'], academic_ambition: 'pass_oriented', collaboration_preference: 'peer_collaboration', meeting_format: 'online', campus: null, weekday: 1, start_time: '10:00', end_time: '12:00', max_members: 4 };
  const criteria: StudySearchCriteria = { course: 'Algebra', study_objectives: ['exam_preparation'], slots: [{ weekday: 1, available_from: '10:00', available_until: '12:00' }] };
  const group: GroupResponse = { ...payload, campus: null, id: 'group-1', course_code: null, description: null, member_count: 1, is_member: false, created_by: null, language: null, offered_level: null, desired_level: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' };
  const createStudyGroup = vi.fn<GroupApiService['createStudyGroup']>();
  const search = vi.fn<StudyGroupSearchService['search']>();
  let page: StudyGroups;
  beforeEach(async () => {
    createStudyGroup.mockReset().mockReturnValue(of(group));
    search.mockReset().mockReturnValue(of([]));
    await TestBed.configureTestingModule({ imports: [StudyGroups, getTranslocoTestingModule()], providers: [provideRouter([]),
      { provide: GroupApiService, useValue: { createStudyGroup } },
      { provide: StudyGroupSearchService, useValue: { search } },
    ] }).compileComponents();
    const fixture = TestBed.createComponent(StudyGroups);
    page = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    page['search'](criteria);
    page['openCreate']();
  });
  it('confirms creation and refreshes search', () => {
    page['createGroup'](payload);
    expect(createStudyGroup).toHaveBeenCalledExactlyOnceWith(payload);
    expect(page['createOpen']()).toBe(false);
    expect(page['notice']()?.key).toBe('studyGroups.creation.created');
    expect(search).toHaveBeenCalledTimes(2);
  });
  it('prevents duplicate requests and closure while pending', () => {
    const pending = new Subject<GroupResponse>();
    createStudyGroup.mockReturnValue(pending);
    page['createGroup'](payload); page['createGroup'](payload); page['closeCreate']();
    expect(createStudyGroup).toHaveBeenCalledTimes(1);
    expect(page['createOpen']()).toBe(true);
    pending.next(group); pending.complete();
  });
  it('allows correction after validation rejection', () => {
    createStudyGroup.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 422 })));
    page['createGroup'](payload);
    expect(page['createError']()).toBe('rejected');
    expect(page['createOpen']()).toBe(true);
    page['createGroup'](payload);
    expect(createStudyGroup).toHaveBeenCalledTimes(2);
  });
  it.each([0, 500])('blocks resubmission after uncertain HTTP %s', (status) => {
    createStudyGroup.mockReturnValue(throwError(() => new HttpErrorResponse({ status })));
    page['createGroup'](payload); page['createGroup'](payload);
    expect(page['createError']()).toBe('uncertain');
    expect(page['createOpen']()).toBe(true);
    expect(createStudyGroup).toHaveBeenCalledTimes(1);
  });
});
