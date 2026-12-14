/**
 * Checks endpoint paths, repeated query parameters, authentication context and
 * response validation through Angular’s HTTP testing backend. Full memberships
 * and join or leave acknowledgements are supplied as fixtures.
 */
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_MODE } from '../../../core/api/api-context';
import { GroupApiService } from './group-api.service';
import { GroupResponse, StudyGroupCreate, StudyGroupSearch } from './group.models';
import type { Observable } from 'rxjs';

const url = '/api/v1/groups';
const id = '550e8400-e29b-41d4-a716-446655440000';
const timestamp = '2026-12-01T10:00:00Z';
const create: StudyGroupCreate = {
  type: 'study', course_name: 'Algorithms', weekday: 1,
  study_objectives: ['exam_preparation'], academic_ambition: 'balanced',
  collaboration_preference: 'peer_collaboration', meeting_format: 'online', campus: null,
  start_time: '16:00:00', end_time: '19:00:00', max_members: 4,
};
const group: GroupResponse = {
  ...create, campus: null, id, description: null, course_code: null, member_count: 1, is_member: false,
  created_by: id, language: null, offered_level: null, desired_level: null,
  created_at: timestamp, updated_at: timestamp,
};
const member = { id, group_id: id, user_id: id, joined_at: timestamp };
const search: StudyGroupSearch = {
  course: 'Algorithms & Data', study_objectives: ['exam_preparation'], weekday: 1,
  available_from: '17:00:00', available_until: '18:00:00',
};

describe('GroupApiService', () => {
  let service: GroupApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(GroupApiService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('browses without filters', () => {
    const next = vi.fn();
    service.browseGroups().subscribe({ next });
    const req = http.expectOne({ method: 'GET', url });
    req.flush([group]);
    expect(next).toHaveBeenCalledExactlyOnceWith([group]);
  });

  it('retrieves joined groups including full groups without discovery filters', () => {
    const joined = { ...group, is_member: true, member_count: group.max_members };
    const next = vi.fn();
    service.getMyGroups().subscribe({ next });
    const req = http.expectOne({ method: 'GET', url: `${url}/me` });
    expect(req.request.params.keys()).toEqual([]);
    req.flush([joined]);
    expect(next).toHaveBeenCalledExactlyOnceWith([joined]);
  });

  it('accepts an empty joined groups list', () => {
    const next = vi.fn();
    service.getMyGroups().subscribe({ next });
    http.expectOne({ method: 'GET', url: `${url}/me` }).flush([]);
    expect(next).toHaveBeenCalledExactlyOnceWith([]);
  });

  it('rejects malformed joined groups responses', () => {
    const next = vi.fn();
    const error = vi.fn();
    service.getMyGroups().subscribe({ next, error });
    http.expectOne({ method: 'GET', url: `${url}/me` }).flush([{}]);
    expect(next).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.any(Error));
  });

  it('serializes optional filters and zero offset', () => {
    service.browseGroups({ ...search, limit: 20, offset: 0 }).subscribe();
    const req = http.expectOne((r) => r.url === url && r.method === 'GET');
    expect(req.request.params.keys().sort()).toEqual([...Object.keys(search), 'limit', 'offset'].sort());
    expect(req.request.params.get('offset')).toBe('0');
    expect(req.request.params.get('course')).toBe(search.course);
    req.flush([]);
  });

  it('sends guided search criteria', () => {
    service.searchStudyGroups(search).subscribe();
    const req = http.expectOne((r) => r.url === `${url}/search` && r.method === 'GET');
    for (const [key, value] of Object.entries(search)) {
      expect(req.request.params.get(key)).toBe(String(value));
    }
    req.flush([]);
  });

  it('creates a study group', () => {
    const next = vi.fn();
    service.createStudyGroup(create).subscribe({ next });
    const req = http.expectOne({ method: 'POST', url });
    expect(req.request.body).toEqual(create);
    req.flush(group, { status: 201, statusText: 'Created' });
    expect(next).toHaveBeenCalledExactlyOnceWith(group);
  });

  it('gets a group and its members', () => {
    const next = vi.fn();
    service.getGroup(id).subscribe({ next });
    http.expectOne({ method: 'GET', url: `${url}/${id}` }).flush(group);
    expect(next).toHaveBeenCalledExactlyOnceWith(group);
    service.getGroupMembers(id).subscribe({ next });
    http.expectOne({ method: 'GET', url: `${url}/${id}/members` }).flush([member]);
    expect(next).toHaveBeenLastCalledWith([member]);
  });

  it('joins without a body and leaves with no response body', () => {
    const next = vi.fn();
    service.joinGroup(id).subscribe({ next });
    const req = http.expectOne({ method: 'POST', url: `${url}/${id}/members` });
    expect(req.request.body).toBeNull();
    req.flush(member, { status: 201, statusText: 'Created' });
    expect(next).toHaveBeenCalledExactlyOnceWith(member);
    service.leaveGroup(id).subscribe({ next });
    http.expectOne({ method: 'DELETE', url: `${url}/${id}/members/me` })
      .flush(null, { status: 204, statusText: 'No Content' });
    expect(next).toHaveBeenLastCalledWith(undefined);
  });

  it('requires authentication and sets a timeout on every endpoint', () => {
    const calls: Observable<unknown>[] = [
      service.browseGroups(), service.getMyGroups(), service.searchStudyGroups(search),
      service.createStudyGroup(create), service.getGroup(id), service.getGroupMembers(id),
      service.joinGroup(id), service.leaveGroup(id)];
    for (const call of calls) {
      const subscription = call.subscribe();
      const req = http.expectOne(() => true);
      expect(req.request.context.get(AUTH_MODE)).toBe('required');
      expect(req.request.timeout).toBe(15_000);
      subscription.unsubscribe();
    }
  });

  it('rejects malformed success responses', () => {
    const error = vi.fn();
    const next = vi.fn();
    service.browseGroups().subscribe({ next, error });
    http.expectOne(url).flush([{}]);
    expect(next).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.any(Error));
  });

  it('serializes multiple objectives as repeated query parameters', () => {
    service.searchStudyGroups({
      course: search.course, weekday: 1,
      available_from: search.available_from, available_until: search.available_until,
      study_objectives: ['exam_preparation', 'exercise_solving'],
    }).subscribe();
    const req = http.expectOne((r) => r.url === `${url}/search`);
    expect(req.request.params.getAll('study_objectives')).toEqual(['exam_preparation', 'exercise_solving']);
    expect(req.request.params.has('academic_goal')).toBe(false);
    expect(req.request.context.get(AUTH_MODE)).toBe('required');
    req.flush([]);
  });

  it('omits empty objective filters in browsing', () => {
    service.browseGroups({ study_objectives: [], offset: 0 }).subscribe();
    const req = http.expectOne((r) => r.url === url);
    expect(req.request.params.has('study_objectives')).toBe(false);
    expect(req.request.params.get('offset')).toBe('0');
    req.flush([]);
  });

  it('creates and retrieves redesigned groups without a legacy goal', () => {
    const payload: StudyGroupCreate = {
      type: 'study', course_name: 'Algorithms', weekday: 1,
      start_time: '16:00:00', end_time: '19:00:00', max_members: 4,
      study_objectives: ['exam_preparation'], academic_ambition: 'balanced',
      collaboration_preference: 'peer_collaboration', meeting_format: 'online', campus: null,
    };
    const response = {
      ...payload, id, description: null, course_code: null, member_count: 1,
      is_member: true, created_by: id, language: null, offered_level: null,
      desired_level: null, created_at: timestamp, updated_at: timestamp,
    };
    const next = vi.fn();
    service.createStudyGroup(payload).subscribe({ next });
    const req = http.expectOne({ method: 'POST', url });
    expect(req.request.body).toEqual(payload);
    req.flush(response);
    expect(next).toHaveBeenCalledExactlyOnceWith(response);
    service.getGroup(id).subscribe({ next });
    http.expectOne(`${url}/${id}`).flush(response);
    expect(next).toHaveBeenLastCalledWith(response);
  });

  it('rejects legacy responses on the redesigned endpoints', () => {
    const error = vi.fn();
    service.browseGroups().subscribe({ error });
    http.expectOne(url).flush([{ ...group, study_objectives: undefined, academic_goal: 'pass' }]);
    expect(error).toHaveBeenCalledWith(expect.any(Error));
  });

  it('preserves backend errors', () => {
    const error = vi.fn();
    service.joinGroup(id).subscribe({ error });
    http.expectOne(`${url}/${id}/members`).flush({ detail: 'Group is full' },
      { status: 409, statusText: 'Conflict' });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ status: 409,
      error: { detail: 'Group is full' } }));
  });
});
