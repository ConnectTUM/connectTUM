import { computed, effect, inject, Injectable, NgZone, signal, untracked } from '@angular/core';
import { Observable, Subscription, switchMap, of, map } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { MatchingApiService } from './matching-api.service';
import { MatchingRequestUpsert, MatchingStateResponse, MatchProposalResponse } from './matching.models';

/**
 * Owns matching state for the authenticated non-administrator session.
 * The page and shell status share this root service across route changes.
 * Opening a matching notification can request a refresh after navigation.
 * Completion notifications instead open My Groups. Request state and proposal
 * details come from the matching API. Lifecycle feedback and save revisions
 * coordinate client presentation.
 */
@Injectable({ providedIn: 'root' })
export class MatchingStateService {
  private readonly auth = inject(AuthService);
  private readonly api = inject(MatchingApiService);
  private readonly zone = inject(NgZone);
  /** Scope snapshots and operations to both the account and its local session generation. */
  private readonly owner = computed(() => {
    const user = this.auth.currentUser();
    return user && user.role !== 'admin' ? `${user.id}:${this.auth.sessionGeneration}` : null;
  });
  private readonly snapshot = signal<MatchingStateResponse | null>(null);
  private readonly match = signal<MatchProposalResponse | null>(null);
  private readonly pending = signal(false);
  private readonly mutating = signal(false);
  private readonly transition = signal<{ proposalId: string | null; message: string | null } | null>(null);
  /** Temporary feedback or a proposal ID the page can correlate with loaded notifications. */
  readonly lifecycleTransition = computed(() => this.ownsState() ? this.transition() : null);
  private readonly saved = signal(0);
  /** Service-local counter incremented after a preference save is fully loaded and applied. */
  readonly saveRevision = this.saved.asReadonly();
  private readonly failure = signal<'load' | 'mutation' | null>(null);
  private readonly loadedOwner = signal<string | null>(null);
  private request = new Subscription();
  /** Most recently confirmed request for this owner, retained after a failed operation. */
  readonly state = computed(() => this.ownsState() ? this.snapshot() : null);
  /** Latest applied proposal view, which can retain a terminal result alongside the request. */
  readonly proposal = computed(() => this.ownsState() ? this.match() : null);
  /** Gate controls during initial loading and mutations while allowing interaction during background reads. */
  readonly busy = computed(() => this.ownsState() && (this.mutating() || (this.pending() && !this.snapshot())));
  /**
   * Classify failures by the operation. A `load` failure keeps any confirmed
   * snapshot usable. A `mutation` failure also gates further writes until a
   * refresh succeeds. This includes failures in the reads after a write.
   */
  readonly error = computed(() => this.ownsState() ? this.failure() : null);

  constructor() {
    effect(onCleanup => {
      const owner = this.owner();
      // Track the owner alone. Refresh reads operation state that must not
      // restart this effect on each response.
      untracked(() => {
        this.request.unsubscribe();
        this.snapshot.set(null);
        this.match.set(null);
        this.transition.set(null);
        this.pending.set(false);
        this.mutating.set(false);
        this.failure.set(null);
        this.loadedOwner.set(owner);
        if (owner) this.refresh();
      });
      if (!owner) return;
      // Start a 15-second interval after the initial refresh for an eligible
      // owner. Ticks run for every status, including inactive and completed.
      // Visibility and connectivity do not directly pause or trigger matching
      // polling. Browser throttling and auth owner changes can affect timing.
      const timer = this.zone.runOutsideAngular(() => setInterval(() => {
        this.zone.run(() => this.refresh());
      }, 15_000));
      onCleanup(() => {
        clearInterval(timer);
        this.request.unsubscribe();
      });
    });
  }

  /**
   * Gate reads and dispatch even before effect cleanup has reset old signals.
   * Check the current generation directly because the auth counter is a
   * plain getter and the computed owner can still be cached.
   */
  private ownsState(): boolean {
    const owner = this.owner();
    return owner !== null && owner === this.loadedOwner() &&
      owner.endsWith(`:${this.auth.sessionGeneration}`);
  }

  /** Request a fresh snapshot from polling, manual refresh or notification navigation. Skip if work is pending. */
  refresh(): void { this.run(() => this.api.getState(), false); }
  /**
   * Save a full preference set and publish a save revision after applying
   * the resulting state. The server can keep an unchanged active request
   * and cancel a pending proposal when changed preferences restart the search.
   */
  save(payload: MatchingRequestUpsert): void { this.run(() => this.api.upsertRequest(payload), true, true); }
  /** Apply the confirmed stop state and show feedback when the returned status is inactive. */
  stop(): void { this.run(() => this.api.stopMatching(), true, false, true); }
  /** Apply the server's state after requesting resumption from saved preferences. */
  resume(): void { this.run(() => this.api.resumeMatching(), true); }

  /**
   * Submit a decision only for the current pending proposal while the caller
   * is undecided and the local clock is before its deadline. The server
   * checks eligibility before it records the decision. A fresh request read
   * establishes the resulting state. Individual consent can leave the request
   * pending. Mutual consent can complete it, and decline can release it to searching.
   */
  decide(accept: boolean): void {
    const proposal = this.proposal();
    const state = this.state();
    if (!proposal || state?.status !== 'proposal_pending' || state.proposal_id !== proposal.id ||
        proposal.status !== 'pending' || proposal.my_decision !== 'pending' ||
        Date.parse(proposal.expires_at) <= Date.now()) return;
    this.run(() => (accept ? this.api.acceptProposal(proposal.id) : this.api.declineProposal(proposal.id)).pipe(
      switchMap(result => {
        if (result.id !== proposal.id) throw new Error('Unexpected proposal');
        return this.api.getState().pipe(map(current => ({ current, result })));
      })
    ), true);
  }

  /**
   * Run one state-loading chain for the captured owner. Reads skip pending
   * work. A mutation requires a confirmed snapshot and may unsubscribe a
   * pending read. Mutations block all other operations through any follow-up
   * reads, preventing repeat actions from this service instance.
   */
  private run(
    operation: () => Observable<MatchingStateResponse | { current: MatchingStateResponse; result: MatchProposalResponse }>,
    mutation: boolean,
    saving = false,
    stopping = false,
  ): void {
    if (!this.ownsState() || this.mutating() || (!mutation && this.pending()) ||
        (mutation && (this.failure() === 'mutation' || !this.snapshot()))) return;
    if (mutation && this.pending()) this.request.unsubscribe();
    const generation = this.auth.sessionGeneration;
    const owner = this.owner();
    // Reject results from superseded sessions, even if the same account signs back in.
    const valid = () => generation === this.auth.sessionGeneration && owner === this.owner() && this.ownsState();
    this.pending.set(true);
    this.mutating.set(mutation);
    this.request = operation().pipe(switchMap(response => {
      const current = 'current' in response ? response.current : response;
      const result = 'current' in response ? response.result : null;
      if (!valid()) return of(null);
      // Follow the current state's proposal ID, which can differ from the
      // decision result. Publish only after the referenced detail is loaded.
      // These separate reads can observe different points in time.
      if (current.status === 'proposal_pending' && current.proposal_id) {
        const id = current.proposal_id;
        return this.api.getProposal(id).pipe(map(proposal => {
          if (proposal.id !== id) throw new Error('Unexpected proposal');
          return { current, proposal };
        }));
      }
      // If the current request has no active proposal to read, use the
      // decision result when available. Ordinary reads can carry forward a
      // cached completion because completed requests do not link to proposal history.
      return of({ current, proposal: result ?? (mutation ? null : this.match()?.status === 'completed' ? this.match() : null) });
    })).subscribe({
      next: response => {
        if (!valid() || !response) return;
        const previous = this.snapshot();
        const current = response.current;
        // Preserve input identity for identical serialized preferences so
        // background refreshes with the same data do not reset an open form.
        if (previous && JSON.stringify(previous.preferences) === JSON.stringify(current.preferences)) {
          current.preferences = previous.preferences;
        }
        if (mutation || previous?.status !== current.status ||
            previous?.updated_at !== current.updated_at || previous?.request_id !== current.request_id) {
          this.transition.set(null);
          if (stopping && current.status === 'inactive') {
            this.transition.set({ proposalId: null, message: 'stopped' });
          } else if (current.status === 'searching' && response.proposal?.status === 'declined' &&
                     response.proposal.my_decision === 'declined') {
            this.transition.set({ proposalId: null, message: 'declinedByYou' });
          } else if (!mutation && current.status === 'searching' &&
                     previous?.status === 'proposal_pending' && previous.proposal_id &&
                     previous.request_id === current.request_id) {
            // A loaded notification can explain why this request returned to searching.
            this.transition.set({ proposalId: previous.proposal_id, message: null });
          }
        }
        this.snapshot.set(current);
        this.match.set(response.proposal);
        this.failure.set(null);
        this.pending.set(false);
        this.mutating.set(false);
        if (saving) this.saved.update(value => value + 1);
      },
      error: () => {
        if (!valid()) return;
        // A write can commit before a timeout, invalid response or failed
        // follow-up read. Keep confirmed data and require a successful refresh
        // before allowing another mutation. A failed refresh keeps that gate.
        this.failure.set(mutation || this.failure() === 'mutation' ? 'mutation' : 'load');
        this.pending.set(false);
        this.mutating.set(false);
      },
    });
  }
}
