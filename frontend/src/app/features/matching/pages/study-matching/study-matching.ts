import { campusLabelKey } from '../../../../shared/utils/campus-label';
import { NotificationStateService } from '../../../notifications/data-access/notification-state.service';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonModule } from 'primeng/button';
import { MatchingPreferences } from '../../components/matching-preferences/matching-preferences';
import { MatchingRequestUpsert } from '../../data-access/matching.models';

import { MatchingStateService } from '../../data-access/matching-state.service';

/**
 * Presents the current partner-search workflow from MatchingStateService.
 * Before a snapshot arrives, the template shows loading or a refreshable
 * error. A later error can appear alongside the last confirmed state.
 *
 * Inactive requests show the preference form, including retained values
 * after a stop. Searching, proposal-pending and suspended requests offer
 * editing and stopping, with resumption available for suspended requests.
 * During a pending proposal, the form warns that changing preferences can
 * cancel the proposal. Completed requests link to My Groups and offer a
 * new search through the same preference form and upsert endpoint.
 *
 * The page submits preferences for automatic partner matching. Candidate
 * ranking, proposal creation and decision validation are handled by the
 * backend. Mutual acceptance commits the final decision, group and initial
 * memberships together. The completed state links to the membership list at
 * `/groups` without using the proposal's group ID for navigation.
 *
 * The route requires authentication and profile readiness, with administrators
 * exempt from the profile check. The state service excludes administrators,
 * so a direct administrator visit can stay in the loading view. Login,
 * onboarding and recovery paths that sanitize the matching return URL fall
 * back to study discovery because the matching path is absent from the allowlist.
 */
@Component({
  selector: 'app-study-matching',
  imports: [DatePipe, TranslocoDirective, ButtonModule, MatchingPreferences, RouterLink],
  templateUrl: './study-matching.html',
  styleUrl: './study-matching.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudyMatching {
  /** Translate known campus identifiers and let the template display custom campus text as received. */
  protected readonly campusLabelKey = campusLabelKey;
  private readonly matching = inject(MatchingStateService);
  protected readonly state = this.matching.state;
  protected readonly busy = this.matching.busy;
  protected readonly error = this.matching.error;
  /**
   * During proposal-pending state, the template shows the partner label,
   * proposed course, schedule, study preferences, format, campus, capacity
   * and deadline. It displays each decision and a waiting message after
   * the caller accepts, or a notice when the partner has already accepted.
   */
  protected readonly proposal = this.matching.proposal;
  /**
   * Local form visibility toggle, cleared after a confirmed save, a page stop
   * action or recreation of the page. The inactive form also renders when
   * this flag is false.
   */
  protected readonly editing = signal(false);
  private readonly notifications = inject(NotificationStateService);
  /**
   * Show direct stop or decline feedback when supplied by the state service.
   * For a pending proposal that returned to searching, correlate its ID
   * with loaded decline, cancellation or expiry notifications. The message
   * depends on both snapshots and may appear after the status changes.
   * A transition directly to suspended uses the status description.
   */
  protected readonly lifecycleMessage = computed(() => {
    const transition = this.matching.lifecycleTransition();
    if (!transition) return null;
    if (transition.message) return transition.message;
    const event = this.notifications.notifications().find(item =>
      item.payload['proposal_id'] === transition.proposalId &&
      ['match_declined', 'match_cancelled', 'match_expired'].includes(item.kind));
    return event?.kind ?? null;
  });

  private readonly now = signal(Date.now());
  /**
   * Disable decisions once the browser clock reaches the deadline. The timer
   * updates this check once a second during a pending proposal. The deadline
   * remains a formatted timestamp. A later API response can show the backend
   * returning the request to searching after acceptance or suspending it
   * after expiry without acceptance.
   */
  protected readonly expired = computed(() => {
    const proposal = this.proposal();
    return !!proposal && Date.parse(proposal.expires_at) <= this.now();
  });

  constructor() {
    // Close editing after the full save response chain succeeds. The counter
    // starts from the service's current value on each page instance.
    let revision = this.matching.saveRevision();
    effect(() => {
      const current = this.matching.saveRevision();
      if (current !== revision) {
        revision = current;
        this.editing.set(false);
      }
    });
    effect(onCleanup => {
      // Proposal replacement, owner invalidation or page destruction cleans
      // up this timer. Polling and search ownership remain with the root service.
      const proposal = this.proposal();
      this.now.set(Date.now());
      if (!proposal || proposal.status !== 'pending') return;
      const timer = setInterval(() => this.now.set(Date.now()), 1000);
      onCleanup(() => clearInterval(timer));
    });
  }

  /** Request fresh shared state, including reconciliation after a failed mutation. */
  protected refresh(): void { this.matching.refresh(); }
  /** Forward a validated form payload and let the shared service coordinate the write. */
  protected save(payload: MatchingRequestUpsert): void {
    this.matching.save(payload);
  }
  /** Close the local editor immediately while the shared service awaits confirmation of the stop. */
  protected stop(): void { this.matching.stop(); this.editing.set(false); }
  protected resume(): void { this.matching.resume(); }
  /**
   * Delegate consent or decline to the shared state owner. The template gates
   * decisions by the current proposal, the caller's decision, busy or editing
   * state, local expiry and mutation errors. The service rechecks actionability.
   */
  protected decide(accept: boolean): void { this.matching.decide(accept); }
}
