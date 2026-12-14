/**
 * Exercises polling, snapshots, reconciliation and proposal decisions with
 * mocked matching APIs and session ownership. Proposal and decision responses
 * are supplied by fixtures. Assertions concern the state consumed by the page
 * and shell, including transition messages.
 */
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../../core/auth/auth.service';
import { MatchingApiService } from './matching-api.service';
import { MatchingStateResponse, MatchProposalResponse } from './matching.models';
import { MatchingStateService } from './matching-state.service';

const inactive: MatchingStateResponse = {
  status: 'inactive', request_id: null, preferences: null, proposal_id: null, updated_at: null,
};
const searching: MatchingStateResponse = { ...inactive, status: 'searching' };

describe('MatchingStateService', () => {
  const user = signal<{ id: string; role: string } | null>(null);
  let generation: number;
  const api = {
    getState: vi.fn(), stopMatching: vi.fn(), resumeMatching: vi.fn(),
    getProposal: vi.fn(), acceptProposal: vi.fn(), declineProposal: vi.fn(),
  };
  let service: MatchingStateService;

  // Keep identity reactive and generation separately mutable so owner changes can be observed
  // before the polling effect is synchronized.
  beforeEach(() => {
    vi.resetAllMocks();
    user.set({ id: 'student', role: 'student' });
    generation = 1;
    api.getState.mockReturnValue(of(searching));
    api.stopMatching.mockReturnValue(of(inactive));
    TestBed.configureTestingModule({ providers: [
      { provide: MatchingApiService, useValue: api },
      { provide: AuthService, useValue: { currentUser: user, get sessionGeneration() { return generation; } } },
    ] });
    service = TestBed.inject(MatchingStateService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  // Run the initial Angular effect under fake timers, then advance past the interval on either
  // side of logout to observe polling cleanup.
  it('polls every fifteen seconds and stops on logout', () => {
    vi.useFakeTimers();
    TestBed.tick();
    vi.advanceTimersByTime(15_000);
    expect(api.getState).toHaveBeenCalledTimes(2);
    user.set(null);
    TestBed.tick();
    vi.advanceTimersByTime(30_000);
    expect(api.getState).toHaveBeenCalledTimes(2);
  });

  it('preserves confirmed state after a failed refresh', () => {
    TestBed.tick();
    api.getState.mockReturnValue(throwError(() => new Error('network')));
    service.refresh();
    expect(service.state()).toEqual(searching);
    expect(service.error()).toBe('load');
    service.stop();
    expect(service.state()).toEqual(inactive);
  });

  // Leave a read pending after the initial snapshot and let the stop operation settle first. A
  // late read would otherwise overwrite the mutation outcome.
  it('allows a mutation to supersede a background read', () => {
    TestBed.tick();
    const response = new Subject<MatchingStateResponse>();
    api.getState.mockReturnValue(response);
    service.refresh();
    expect(service.busy()).toBe(false);
    service.stop();
    response.next(searching);
    expect(service.state()).toEqual(inactive);
  });

  it('loads persisted matching state', () => {
    TestBed.tick();
    expect(api.getState).toHaveBeenCalledTimes(1);
    expect(service.state()).toEqual(searching);
  });

  it('updates shared state only after stop succeeds', () => {
    TestBed.tick();
    const response = new Subject<MatchingStateResponse>();
    api.stopMatching.mockReturnValue(response);
    service.stop();
    service.stop();
    service.refresh();
    expect(api.stopMatching).toHaveBeenCalledTimes(1);
    expect(api.getState).toHaveBeenCalledTimes(1);
    expect(service.state()).toEqual(searching);
    expect(service.busy()).toBe(true);
    response.next(inactive);
    response.complete();
    expect(service.state()).toEqual(inactive);
    expect(service.busy()).toBe(false);
  });

  it('requires reconciliation after a failed mutation', () => {
    TestBed.tick();
    api.stopMatching.mockReturnValue(throwError(() => new Error('network')));
    service.stop();
    expect(service.error()).toBe('mutation');
    service.stop();
    expect(api.stopMatching).toHaveBeenCalledTimes(1);
    service.refresh();
    expect(service.error()).toBeNull();
    api.stopMatching.mockReturnValue(of(inactive));
    service.stop();
    expect(service.state()).toEqual(inactive);
  });

  it('hides old state immediately on logout', () => {
    TestBed.tick();
    generation++;
    user.set(null);
    expect(service.state()).toBeNull();
    TestBed.tick();
    service.refresh();
    expect(api.getState).toHaveBeenCalledTimes(1);
  });

  // Emit from the previous request after changing ownership and before running the new owner’s
  // effect. This exercises the callback and visibility checks ahead of cleanup.
  it('rejects a response from a superseded session', () => {
    const response = new Subject<MatchingStateResponse>();
    api.getState.mockReturnValue(response);
    TestBed.tick();
    generation++;
    user.set({ id: 'other', role: 'student' });
    response.next(searching);
    expect(service.state()).toBeNull();
    api.getState.mockReturnValue(of(inactive));
    TestBed.tick();
    expect(service.state()).toEqual(inactive);
    response.complete();
  });

  it('does not request matching state for administrators', () => {
    user.set({ id: 'admin', role: 'admin' });
    TestBed.tick();
    expect(api.getState).not.toHaveBeenCalled();
    expect(service.state()).toBeNull();
  });
  // Pair pending state with separate proposal detail and mutation responses. The API double
  // accepts short fixture IDs here. The API suite exercises wire validation with UUIDs.
  describe('proposal decisions', () => {
    const proposal: MatchProposalResponse = {
      id: 'proposal', status: 'pending', partner_display_name: 'Student',
      my_decision: 'pending', partner_decision: 'pending',
      created_at: '2020-01-01T00:00:00Z', expires_at: '2099-01-01T00:00:00Z', group_id: null,
      group: { type: 'study', course_name: 'Algorithms', weekday: 1, start_time: '14:00', end_time: '16:00',
        max_members: 4, study_objectives: ['exam_preparation'], academic_ambition: 'balanced',
        collaboration_preference: 'peer_collaboration', meeting_format: 'online', campus: null },
    };
    const pending: MatchingStateResponse = { ...searching, status: 'proposal_pending', proposal_id: proposal.id };

    beforeEach(() => {
      api.getState.mockReturnValue(of(pending));
      api.getProposal.mockReturnValue(of(proposal));
    });

    it('loads the pending proposal', () => {
      TestBed.tick();
      expect(api.getProposal).toHaveBeenCalledWith(proposal.id);
      expect(service.proposal()).toEqual(proposal);
    });

    it('waits for the partner after individual acceptance', () => {
      TestBed.tick();
      const accepted: MatchProposalResponse = { ...proposal, my_decision: 'accepted' };
      api.acceptProposal.mockReturnValue(of(accepted));
      api.getProposal.mockReturnValue(of(accepted));
      service.decide(true);
      service.decide(true);
      expect(api.acceptProposal).toHaveBeenCalledExactlyOnceWith(proposal.id);
      expect(service.state()?.status).toBe('proposal_pending');
      expect(service.proposal()).toEqual(accepted);
    });

    it('shows completion after mutual acceptance', () => {
      TestBed.tick();
      const completed: MatchProposalResponse = { ...proposal, status: 'completed', my_decision: 'accepted', partner_decision: 'accepted', group_id: 'group' };
      api.acceptProposal.mockReturnValue(of(completed));
      api.getState.mockReturnValue(of({ ...searching, status: 'completed' }));
      service.decide(true);
      expect(service.state()?.status).toBe('completed');
      expect(service.proposal()).toEqual(completed);
    });

    it('refreshes matching state after declining', () => {
      TestBed.tick();
      api.declineProposal.mockReturnValue(of({ ...proposal, status: 'declined', my_decision: 'declined' }));
      api.getState.mockReturnValue(of(searching));
      service.decide(false);
      expect(api.declineProposal).toHaveBeenCalledExactlyOnceWith(proposal.id);
      expect(service.state()?.status).toBe('searching');
      expect(service.lifecycleTransition()?.message).toBe('declinedByYou');
    });

    it('tracks a released proposal until a new state supersedes it', () => {
      TestBed.tick();
      api.getState.mockReturnValue(of(searching));
      service.refresh();
      expect(service.lifecycleTransition()).toEqual({ proposalId: proposal.id, message: null });
      service.refresh();
      expect(service.lifecycleTransition()?.proposalId).toBe(proposal.id);
      service.stop();
      expect(service.lifecycleTransition()?.message).toBe('stopped');
      user.set(null);
      expect(service.lifecycleTransition()).toBeNull();
    });

    it('blocks expired proposals', () => {
      api.getProposal.mockReturnValue(of({ ...proposal, expires_at: '2020-01-02T00:00:00Z' }));
      TestBed.tick();
      service.decide(true);
      service.decide(false);
      expect(api.acceptProposal).not.toHaveBeenCalled();
      expect(api.declineProposal).not.toHaveBeenCalled();
    });

    it('blocks concurrent decisions and requires reconciliation after failure', () => {
      TestBed.tick();
      const response = new Subject<MatchProposalResponse>();
      api.acceptProposal.mockReturnValue(response);
      service.decide(true);
      service.decide(false);
      expect(api.declineProposal).not.toHaveBeenCalled();
      response.error(new Error('network'));
      service.decide(true);
      expect(api.acceptProposal).toHaveBeenCalledTimes(1);
      expect(service.error()).toBe('mutation');
    });
  });

});
