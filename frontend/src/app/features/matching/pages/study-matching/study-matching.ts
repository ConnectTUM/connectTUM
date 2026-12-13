import { campusLabelKey } from '../../../../shared/utils/campus-label';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { MatchingPreferences } from '../../components/matching-preferences/matching-preferences';
import { MatchingRequestUpsert } from '../../data-access/matching.models';

import { MatchingStateService } from '../../data-access/matching-state.service';

@Component({
  selector: 'app-study-matching',
  imports: [DatePipe, TranslocoDirective, ButtonModule, MatchingPreferences, RouterLink],
  templateUrl: './study-matching.html',
  styleUrl: './study-matching.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudyMatching {
  protected readonly campusLabelKey = campusLabelKey;
  private readonly matching = inject(MatchingStateService);
  protected readonly state = this.matching.state;
  protected readonly busy = this.matching.busy;
  protected readonly error = this.matching.error;
  protected readonly proposal = this.matching.proposal;
  protected readonly editing = signal(false);

  private readonly now = signal(Date.now());
  protected readonly expired = computed(() => {
    const proposal = this.proposal();
    return !!proposal && Date.parse(proposal.expires_at) <= this.now();
  });

  constructor() {
    let revision = this.matching.saveRevision();
    effect(() => {
      const current = this.matching.saveRevision();
      if (current !== revision) {
        revision = current;
        this.editing.set(false);
      }
    });
    effect(onCleanup => {
      const proposal = this.proposal();
      this.now.set(Date.now());
      if (!proposal || proposal.status !== 'pending') return;
      const timer = setInterval(() => this.now.set(Date.now()), 1000);
      onCleanup(() => clearInterval(timer));
    });
  }

  protected refresh(): void { this.matching.refresh(); }
  protected save(payload: MatchingRequestUpsert): void {
    this.matching.save(payload);
  }
  protected stop(): void { this.matching.stop(); this.editing.set(false); }
  protected resume(): void { this.matching.resume(); }
  protected decide(accept: boolean): void { this.matching.decide(accept); }
}
