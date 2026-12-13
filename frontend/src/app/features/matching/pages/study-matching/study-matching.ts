import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { Observable } from 'rxjs';
import { AuthService } from '../../../../core/auth/auth.service';
import { MatchingPreferences } from '../../components/matching-preferences/matching-preferences';
import { MatchingApiService } from '../../data-access/matching-api.service';
import { MatchingRequestUpsert, MatchingStateResponse, MatchProposalResponse } from '../../data-access/matching.models';

@Component({
  selector: 'app-study-matching',
  imports: [DatePipe, TranslocoDirective, ButtonModule, MatchingPreferences],
  templateUrl: './study-matching.html',
  styleUrl: './study-matching.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudyMatching implements OnInit {
  private readonly api = inject(MatchingApiService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly state = signal<MatchingStateResponse | null>(null);
  protected readonly busy = signal(false);
  protected readonly editing = signal(false);
  protected readonly error = signal<'load' | 'mutation' | null>(null);

  protected readonly proposal = signal<MatchProposalResponse | null>(null);

  protected decide(accept: boolean): void {
    const proposal = this.proposal();
    if (!proposal || this.busy() || this.error() || proposal.status !== 'pending' ||
        proposal.my_decision !== 'pending' || Date.parse(proposal.expires_at) <= Date.now()) return;
    this.loadProposal(proposal.id, accept);
  }

  private loadProposal(id: string, decision?: boolean): void {
    const generation = this.auth.sessionGeneration;
    this.busy.set(true);
    const request = decision === undefined ? this.api.getProposal(id) :
      decision ? this.api.acceptProposal(id) : this.api.declineProposal(id);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: proposal => {
        if (generation !== this.auth.sessionGeneration) return;
        this.busy.set(false);
        if (proposal.id !== id) {
          this.error.set('load');
          return;
        }
        this.proposal.set(proposal);
        if (decision !== undefined) {
          this.refresh();
        }
      },
      error: () => {
        if (generation !== this.auth.sessionGeneration) return;
        this.busy.set(false);
        this.error.set(decision === undefined ? 'load' : 'mutation');
      },
    });
  }

  ngOnInit(): void {
    this.refresh();
  }

  protected refresh(): void {
    this.run(() => this.api.getState(), false);
  }

  protected save(payload: MatchingRequestUpsert): void {
    this.run(() => this.api.upsertRequest(payload), true);
  }

  protected stop(): void {
    this.run(() => this.api.stopMatching(), true);
  }

  protected resume(): void {
    this.run(() => this.api.resumeMatching(), true);
  }

  private run(request: () => Observable<MatchingStateResponse>, mutation: boolean): void {
    if (this.busy() || (mutation && (this.error() || !this.state()))) return;
    const generation = this.auth.sessionGeneration;
    this.busy.set(true);
    this.error.set(null);
    request().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: state => {
        if (generation !== this.auth.sessionGeneration) return;
        this.state.set(state);
        if (mutation || (state.proposal_id && this.proposal()?.id !== state.proposal_id)) {
          this.proposal.set(null);
        }
        this.editing.set(false);
        this.busy.set(false);
        if (state.status === 'proposal_pending' && state.proposal_id) {
          this.loadProposal(state.proposal_id);
        } else if (this.proposal()?.status === 'pending') {
          this.proposal.set(null);
        }
      },
      error: () => {
        if (generation !== this.auth.sessionGeneration) return;
        // A failed mutation may already have committed. Require a fresh read.
        this.error.set(mutation ? 'mutation' : 'load');
        this.busy.set(false);
      },
    });
  }
}
