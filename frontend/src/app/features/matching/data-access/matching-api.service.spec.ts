/**
 * Checks matching endpoint contracts through HttpTestingController and
 * exercises runtime guards directly with crafted preference, state and proposal
 * data. The fixtures supply all lifecycle outcomes.
 */
import type { Observable } from "rxjs";
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTH_MODE } from '../../../core/api/api-context';
import { MatchingApiService } from './matching-api.service';
import { MatchingRequestUpsert, MatchingStateResponse, MatchProposalResponse } from './matching.models';
import { isMatchingRequestUpsert, isMatchingStateResponse, isMatchProposalResponse } from './matching-response.validation';

const id = '550e8400-e29b-41d4-a716-446655440000';
const url = '/api/v1/matching';
const payload: MatchingRequestUpsert = {
  course: 'Algorithms', study_objectives: ['exam_preparation'], academic_ambition: 'balanced',
  collaboration_preference: 'peer_collaboration', min_capacity: 2, max_capacity: 4,
  min_session_duration: 60, max_session_duration: 120, meeting_formats: ['online'], campuses: [],
  availability: [{ weekday: 1, available_from: '14:00:00', available_until: '17:00:00' }],
};
const state: MatchingStateResponse = { status: 'inactive', request_id: null, preferences: null, proposal_id: null, updated_at: null };
const proposal: MatchProposalResponse = {
  id, status: 'pending', partner_display_name: 'Student', my_decision: 'pending', partner_decision: 'pending',
  created_at: '2026-12-13T10:00:00Z', expires_at: '2026-12-14T10:00:00Z', group_id: null,
  group: { type: 'study', course_name: 'Algorithms', weekday: 1, start_time: '14:00:00', end_time: '16:00:00',
    max_members: 4, study_objectives: ['exam_preparation'], academic_ambition: 'balanced',
    collaboration_preference: 'peer_collaboration', meeting_format: 'online', campus: null },
};

describe('MatchingApiService', () => {
  let service: MatchingApiService;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(MatchingApiService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());
  it('uses the seven agreed authenticated endpoints', () => {
    const calls = [
      { call: service.getState(), method: 'GET', path: '/me', body: null, response: state },
      { call: service.upsertRequest(payload), method: 'PUT', path: '/me', body: payload, response: state },
      { call: service.stopMatching(), method: 'DELETE', path: '/me', body: null, response: state },
      { call: service.resumeMatching(), method: 'POST', path: '/me/resume', body: null, response: state },
      { call: service.getProposal(id), method: 'GET', path: `/proposals/${id}`, body: null, response: proposal },
      { call: service.acceptProposal(id), method: 'POST', path: `/proposals/${id}/accept`, body: null, response: proposal },
      { call: service.declineProposal(id), method: 'POST', path: `/proposals/${id}/decline`, body: null, response: proposal },
    ];
    for (const item of calls) {
      const next = vi.fn();
      (item.call as Observable<unknown>).subscribe({ next });
      const req = http.expectOne({ method: item.method, url: url + item.path });
      expect(req.request.body).toEqual(item.body);
      expect(req.request.context.get(AUTH_MODE)).toBe('required');
      expect(req.request.timeout).toBe(15_000);
      req.flush(item.response);
      expect(next).toHaveBeenCalledExactlyOnceWith(item.response);
    }
  });
  it('rejects malformed state responses', () => {
    const error = vi.fn();
    service.getState().subscribe({ error });
    http.expectOne(`${url}/me`).flush({ status: 'unknown' });
    expect(error).toHaveBeenCalledExactlyOnceWith(new Error('Invalid matching API response'));
  });
  it('propagates proposal conflicts', () => {
    const error = vi.fn();
    service.acceptProposal(id).subscribe({ error });
    http.expectOne(`${url}/proposals/${id}/accept`).flush({ detail: 'expired' }, { status: 409, statusText: 'Conflict' });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
  });
});

// Vary preference ranges, availability and proposal data independently to exercise validation at
// the client boundary.
describe('matching response validation', () => {
  it('accepts valid preferences, state and proposal', () => {
    expect(isMatchingRequestUpsert(payload)).toBe(true);
    expect(isMatchingStateResponse(state)).toBe(true);
    expect(isMatchingStateResponse({ ...state, status: 'searching', request_id: id, preferences: payload })).toBe(true);
    expect(isMatchProposalResponse(proposal)).toBe(true);
  });
  it('rejects invalid ranges and duplicate objectives', () => {
    expect(isMatchingRequestUpsert({ ...payload, max_capacity: 1 })).toBe(false);
    expect(isMatchingRequestUpsert({ ...payload, max_session_duration: 1441 })).toBe(false);
    expect(isMatchingRequestUpsert({ ...payload, study_objectives: ['exam_preparation', 'exam_preparation'] })).toBe(false);
  });
  it('rejects duplicate or offset-aware availability', () => {
    expect(isMatchingRequestUpsert({ ...payload, availability: [...payload.availability, ...payload.availability] })).toBe(false);
    expect(isMatchingRequestUpsert({ ...payload, availability: [{ ...payload.availability[0], available_from: '14:00:00Z' }] })).toBe(false);
  });
  it('requires campuses exactly for physical formats', () => {
    expect(isMatchingRequestUpsert({ ...payload, meeting_formats: ['hybrid'] })).toBe(false);
    expect(isMatchingRequestUpsert({ ...payload, campuses: ['garching'] })).toBe(false);
    expect(isMatchingRequestUpsert({ ...payload, meeting_formats: ['hybrid'], campuses: ['garching'] })).toBe(true);
  });
  it('rejects invalid proposal deadlines and nested group data', () => {
    expect(isMatchProposalResponse({ ...proposal, expires_at: proposal.created_at })).toBe(false);
    expect(isMatchProposalResponse({ ...proposal, group: { ...proposal.group, weekday: 8 } })).toBe(false);
    expect(isMatchProposalResponse({ ...proposal, partner_decision: 'unknown' })).toBe(false);
  });
});
