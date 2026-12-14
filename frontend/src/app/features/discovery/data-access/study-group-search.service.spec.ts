/**
 * Exercises subscription-time validation, per-window request construction and
 * result aggregation with a GroupApiService double. Fixtures establish client
 * ordering and deduplication for the supplied lists.
 */
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of, throwError } from 'rxjs';

import { GroupApiService } from '../../groups/data-access/group-api.service';
import { GroupResponse } from '../../groups/data-access/group.models';
import { StudyGroupSearchService, StudySearchCriteria } from './study-group-search.service';

const group: GroupResponse = {
  id: 'group-1', type: 'study', description: null, max_members: 5, member_count: 2, is_member: false,
  course_code: null, course_name: 'Algebra', study_objectives: ['exam_preparation'], academic_ambition: 'balanced', collaboration_preference: 'peer_collaboration', meeting_format: 'online', campus: null, weekday: 1,
  start_time: '10:00:00', end_time: '12:00:00', created_by: null, language: null,
  offered_level: null, desired_level: null, created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};
const criteria: StudySearchCriteria = {
  course: ' Algebra ', study_objectives: ['exam_preparation'],
  slots: [{ weekday: 1, available_from: '10:00', available_until: '12:00' }],
};

describe('StudyGroupSearchService', () => {
  const search = vi.fn<GroupApiService['searchStudyGroups']>();
  let service: StudyGroupSearchService;

  beforeEach(() => {
    search.mockReset();
    search.mockReturnValue(of([group]));
    TestBed.configureTestingModule({ providers: [{ provide: GroupApiService, useValue: { searchStudyGroups: search } }] });
    service = TestBed.inject(StudyGroupSearchService);
  });

  it('searches with trimmed course and the selected slot', async () => {
    const result = service.search(criteria);
    expect(search).not.toHaveBeenCalled();
    expect(await firstValueFrom(result)).toEqual([group]);
    expect(search).toHaveBeenCalledExactlyOnceWith({ course: 'Algebra', study_objectives: ['exam_preparation'], ...criteria.slots[0] });
  });

  // Duplicate one requested window and share a group ID across two responses to exercise
  // independent deduplication of input slots and output groups.
  it('deduplicates slots and combines distinct groups in slot order', async () => {
    const other = { ...group, id: 'group-2' };
    search.mockReturnValueOnce(of([group])).mockReturnValueOnce(of([other, group]));
    const slots = [...criteria.slots, ...criteria.slots, { ...criteria.slots[0], weekday: 3 as const }];
    expect(await firstValueFrom(service.search({ ...criteria, slots }))).toEqual([group, other]);
    expect(search).toHaveBeenCalledTimes(2);
  });

  it('returns an empty result when no groups are found', async () => {
    search.mockReturnValue(of([]));
    expect(await firstValueFrom(service.search(criteria))).toEqual([]);
  });

  it('rejects empty criteria before requesting groups', async () => {
    await expect(firstValueFrom(service.search({ ...criteria, slots: [] }))).rejects.toThrow();
    expect(search).not.toHaveBeenCalled();
  });

  it('rejects reversed time intervals before requesting groups', async () => {
    await expect(firstValueFrom(service.search({ ...criteria, slots: [{ weekday: 1, available_from: '12:00', available_until: '10:00' }] }))).rejects.toThrow();
    expect(search).not.toHaveBeenCalled();
  });

  // Inject the failure into the single-window baseline to isolate error propagation.
  it('preserves request errors rather than returning incomplete results', async () => {
    const error = new Error('Request failed');
    search.mockReturnValue(throwError(() => error));
    await expect(firstValueFrom(service.search(criteria))).rejects.toBe(error);
  });
});
