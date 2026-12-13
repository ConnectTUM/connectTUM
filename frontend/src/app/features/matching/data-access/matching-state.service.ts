import { computed, effect, inject, Injectable, NgZone, signal, untracked } from '@angular/core';
import { Observable, Subscription, switchMap, of, map } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { MatchingApiService } from './matching-api.service';
import { MatchingRequestUpsert, MatchingStateResponse, MatchProposalResponse } from './matching.models';

@Injectable({ providedIn: 'root' })
export class MatchingStateService {
  private readonly auth = inject(AuthService);
  private readonly api = inject(MatchingApiService);
  private readonly zone = inject(NgZone);
  private readonly owner = computed(() => {
    const user = this.auth.currentUser();
    return user && user.role !== 'admin' ? `${user.id}:${this.auth.sessionGeneration}` : null;
  });
  private readonly snapshot = signal<MatchingStateResponse | null>(null);
  private readonly match = signal<MatchProposalResponse | null>(null);
  private readonly pending = signal(false);
  private readonly mutating = signal(false);
  private readonly transition = signal<{ proposalId: string | null; message: string | null } | null>(null);
  readonly lifecycleTransition = computed(() => this.ownsState() ? this.transition() : null);
  private readonly saved = signal(0);
  readonly saveRevision = this.saved.asReadonly();
  private readonly failure = signal<'load' | 'mutation' | null>(null);
  private readonly loadedOwner = signal<string | null>(null);
  private request = new Subscription();
  readonly state = computed(() => this.ownsState() ? this.snapshot() : null);
  readonly proposal = computed(() => this.ownsState() ? this.match() : null);
  readonly busy = computed(() => this.ownsState() && (this.mutating() || (this.pending() && !this.snapshot())));
  readonly error = computed(() => this.ownsState() ? this.failure() : null);

  constructor() {
    effect(onCleanup => {
      const owner = this.owner();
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
      const timer = this.zone.runOutsideAngular(() => setInterval(() => {
        this.zone.run(() => this.refresh());
      }, 15_000));
      onCleanup(() => {
        clearInterval(timer);
        this.request.unsubscribe();
      });
    });
  }

  private ownsState(): boolean {
    const owner = this.owner();
    return owner !== null && owner === this.loadedOwner() &&
      owner.endsWith(`:${this.auth.sessionGeneration}`);
  }

  refresh(): void { this.run(() => this.api.getState(), false); }
  save(payload: MatchingRequestUpsert): void { this.run(() => this.api.upsertRequest(payload), true, true); }
  stop(): void { this.run(() => this.api.stopMatching(), true, false, true); }
  resume(): void { this.run(() => this.api.resumeMatching(), true); }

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
    const valid = () => generation === this.auth.sessionGeneration && owner === this.owner() && this.ownsState();
    this.pending.set(true);
    this.mutating.set(mutation);
    this.request = operation().pipe(switchMap(response => {
      const current = 'current' in response ? response.current : response;
      const result = 'current' in response ? response.result : null;
      if (!valid()) return of(null);
      if (current.status === 'proposal_pending' && current.proposal_id) {
        const id = current.proposal_id;
        return this.api.getProposal(id).pipe(map(proposal => {
          if (proposal.id !== id) throw new Error('Unexpected proposal');
          return { current, proposal };
        }));
      }
      return of({ current, proposal: result ?? (mutation ? null : this.match()?.status === 'completed' ? this.match() : null) });
    })).subscribe({
      next: response => {
        if (!valid() || !response) return;
        const previous = this.snapshot();
        const current = response.current;
        // Preserve the form input identity during unchanged background reads.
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
        this.failure.set(mutation || this.failure() === 'mutation' ? 'mutation' : 'load');
        this.pending.set(false);
        this.mutating.set(false);
      },
    });
  }
}
